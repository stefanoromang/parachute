"""Unified 4-mode BF16 Multimodal SFT trainer for Dive-Vision-0.8B (Qwen3.5-0.8B).

Initialized from Apache-2.0 `OmniJev/OneJev-0.8B` (Qwen3_5ForConditionalGeneration):
- Keeps the ViT vision encoder frozen so visual features stay rock-solid & mmproj stays fast/clean,
  while full-parameter BF16 fine-tuning the multimodal merger + all 24 DeltaNet/Attention LM layers.
- Exact masked lm_head cross-entropy strictly on assistant completion tokens (`label != -100`):
  cuts 248K-vocab logits VRAM by ~30x and accelerates A100 BF16 training 3-4x!
- Evaluates ALL 4 modes on held-out validation splits:
  (A) UIA DOM RIL exact acc & syntax
  (B) Real Desktop/Web Visual Pixel Grounding (WaveUI / ShowUI bbox hit-rate & L2)
  (C) 2-Frame DXGI Motion & Game Control accuracy
  (D) OneJev System-1 Voice + Visual Judge single-letter exact accuracy
"""

from __future__ import annotations

import argparse
import json
import math
import os
import random
import time
from collections import defaultdict
from pathlib import Path
from typing import Any

import torch
from PIL import Image
from transformers import (
    AutoModelForImageTextToText,
    AutoProcessor,
    get_cosine_schedule_with_warmup,
)

from vision_schema import parse_ril, score_visual_grounding


def load_jsonl(path: Path) -> list[dict[str, Any]]:
    with path.open("r", encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def build_chat_messages(row: dict[str, Any]) -> list[dict[str, Any]]:
    user_text = row["user"]
    images = row.get("images") or []
    if not images:
        content: Any = user_text
    else:
        parts = user_text.split("<image>")
        content = []
        for idx, chunk in enumerate(parts):
            if chunk:
                content.append({"type": "text", "text": chunk})
            if idx < len(images):
                content.append({"type": "image"})
        # Safety fallback if prompt omitted explicit <image> markers
        if len(parts) - 1 < len(images):
            for _ in range(len(images) - (len(parts) - 1)):
                content.insert(0, {"type": "image"})
    return [
        {"role": "system", "content": row["system"]},
        {"role": "user", "content": content},
    ]


def assistant_prefix_and_completion(row: dict[str, Any]) -> tuple[str, str]:
    """Exact Qwen3.5 / OneJev non-thinking assistant prefill!"""
    if row["mode"] == "onejev":
        # Byte-identical to `onejev.rs`: `<think>\n\n</think>\n\n` -> single uppercase letter!
        return "<think>\n\n</think>\n\n", row["target"] + "<|im_end|>"
    target = row["target"]
    assert target.startswith("«"), target
    # Direct RIL prefill: `<think>\n\n</think>\n«` -> RIL payload + `»<|im_end|>`
    return "<think>\n\n</think>\n«", target[1:] + "<|im_end|>"


def estimate_row_length(r: dict[str, Any]) -> int:
    return (
        len(r.get("system", "")) + len(r.get("user", "")) + len(r.get("target", ""))
    ) // 4 + 136 * len(r.get("images") or [])


def build_length_grouped_microbatches(
    rows: list[dict[str, Any]],
    batch_size: int,
    seed: int,
) -> list[list[dict[str, Any]]]:
    """Packs uniform-length microbatches while keeping optimizer steps mode-balanced."""
    rng = random.Random(seed)
    idxs = list(range(len(rows)))
    rng.shuffle(idxs)
    lengths = [estimate_row_length(r) for r in rows]
    mega = max(batch_size * 32, 128)
    microbatches: list[list[dict[str, Any]]] = []
    for start in range(0, len(idxs), mega):
        chunk = idxs[start : start + mega]
        chunk.sort(key=lambda i: lengths[i])
        for j in range(0, len(chunk), batch_size):
            mb = [rows[k] for k in chunk[j : j + batch_size]]
            if len(mb) == batch_size:
                microbatches.append(mb)
    rng.shuffle(microbatches)
    return microbatches


class DiveVisionCollator:
    def __init__(self, processor, data_dir: Path, max_len: int = 896):
        self.processor = processor
        self.tokenizer = processor.tokenizer
        self.data_dir = data_dir
        self.max_len = max_len
        self.pad_id = self.tokenizer.pad_token_id
        if self.pad_id is None:
            self.pad_id = self.tokenizer.eos_token_id
        self.eos_id = self.tokenizer.convert_tokens_to_ids("<|im_end|>")
        if self.eos_id is None or self.eos_id < 0:
            self.eos_id = self.tokenizer.eos_token_id

    def _encode_single(self, row: dict[str, Any]) -> dict[str, Any]:
        msgs = build_chat_messages(row)
        prefix_tail, comp_text = assistant_prefix_and_completion(row)
        prompt_str = (
            self.processor.apply_chat_template(
                msgs, tokenize=False, add_generation_prompt=True
            )
            + prefix_tail
        )
        # Avoid doubling `<think>\n\n</think>` if template already inserted empty think tags
        prompt_str = prompt_str.replace(
            "<think>\n\n</think>\n\n<think>\n\n</think>\n", "<think>\n\n</think>\n"
        )
        full_str = prompt_str + comp_text

        rel_imgs = row.get("images") or []
        pil_imgs = [Image.open(self.data_dir / p).convert("RGB") for p in rel_imgs] if rel_imgs else None

        enc_full = self.processor(
            text=[full_str],
            images=pil_imgs,
            return_tensors="pt",
            padding=False,
        )
        # Tokenize completion strictly to find exact assistant label boundary
        comp_ids = self.tokenizer(comp_text, add_special_tokens=False)["input_ids"]
        n_comp = max(1, len(comp_ids))

        ids = enc_full["input_ids"][0]
        mm_types = (
            enc_full["mm_token_type_ids"][0]
            if "mm_token_type_ids" in enc_full and enc_full["mm_token_type_ids"] is not None
            else torch.zeros_like(ids)
        )
        if ids.shape[0] > self.max_len and pil_imgs is None:
            # Safe middle truncation only on text-only rows (never cut image placeholder tokens!)
            keep_head = self.max_len - n_comp
            ids = torch.cat([ids[:keep_head], ids[-n_comp:]], dim=0)
            mm_types = torch.zeros_like(ids)

        labels = torch.full_like(ids, -100)
        labels[-n_comp:] = ids[-n_comp:]

        out: dict[str, Any] = {
            "input_ids": ids,
            "attention_mask": torch.ones_like(ids),
            "labels": labels,
            "mm_token_type_ids": mm_types,
        }
        if "pixel_values" in enc_full and enc_full["pixel_values"] is not None:
            out["pixel_values"] = enc_full["pixel_values"]
        if "image_grid_thw" in enc_full and enc_full["image_grid_thw"] is not None:
            out["image_grid_thw"] = enc_full["image_grid_thw"]
        return out

    def __call__(self, batch: list[dict[str, Any]]) -> dict[str, torch.Tensor]:
        items = [self._encode_single(r) for r in batch]
        max_l = max(x["input_ids"].shape[0] for x in items)
        # Coarse 64-token buckets minimize padding waste while keeping shapes clean.
        max_l = ((max_l + 63) // 64) * 64

        bs = len(items)
        input_ids = torch.full((bs, max_l), self.pad_id, dtype=torch.long)
        attention_mask = torch.zeros((bs, max_l), dtype=torch.long)
        labels = torch.full((bs, max_l), -100, dtype=torch.long)
        mm_token_type_ids = torch.zeros((bs, max_l), dtype=torch.long)
        pv_list = []
        grid_list = []

        for i, it in enumerate(items):
            L = it["input_ids"].shape[0]
            input_ids[i, :L] = it["input_ids"]
            attention_mask[i, :L] = it["attention_mask"]
            labels[i, :L] = it["labels"]
            mm_token_type_ids[i, :L] = it["mm_token_type_ids"]
            if "pixel_values" in it:
                pv_list.append(it["pixel_values"])
            if "image_grid_thw" in it:
                grid_list.append(it["image_grid_thw"])

        collated: dict[str, torch.Tensor] = {
            "input_ids": input_ids,
            "attention_mask": attention_mask,
            "labels": labels,
            "mm_token_type_ids": mm_token_type_ids,
        }
        if pv_list:
            collated["pixel_values"] = torch.cat(pv_list, dim=0)
        if grid_list:
            collated["image_grid_thw"] = torch.cat(grid_list, dim=0)
        return collated


def compute_masked_loss(model, batch: dict[str, torch.Tensor], autocast_dtype: torch.dtype) -> torch.Tensor:
    """Exact cross-entropy strictly on assistant completion tokens (`label != -100`)."""
    raw = model.get_base_model() if hasattr(model, "get_base_model") else model
    base_model = raw.model if hasattr(raw, "model") else raw
    labels = batch["labels"]
    model_inputs = {k: v for k, v in batch.items() if k != "labels"}
    with torch.amp.autocast("cuda", dtype=autocast_dtype):
        outputs = base_model(**model_inputs, use_cache=False)
        hidden = outputs.last_hidden_state[:, :-1, :]
        shift_labels = labels[:, 1:]
        valid = shift_labels != -100
        if valid.any():
            logits = raw.lm_head(hidden[valid])
            return torch.nn.functional.cross_entropy(logits.float(), shift_labels[valid])
        return hidden.sum() * 0.0


@torch.no_grad()
def eval_val_loss(
    model,
    collator: DiveVisionCollator,
    val_rows: list[dict[str, Any]],
    batch_size: int,
    autocast_dtype: torch.dtype,
    max_rows: int = 160,
) -> float:
    model.eval()
    subset = val_rows[:max_rows]
    losses = []
    for i in range(0, len(subset), batch_size):
        mb = subset[i : i + batch_size]
        batch = {k: v.to("cuda") for k, v in collator(mb).items()}
        loss = compute_masked_loss(model, batch, autocast_dtype)
        losses.append(float(loss.item()))
    model.train()
    return sum(losses) / max(1, len(losses))


@torch.no_grad()
def evaluate_all_modes(
    model,
    processor,
    val_rows: list[dict[str, Any]],
    data_dir: Path,
    max_per_mode: int = 160,
) -> dict[str, Any]:
    model.eval()
    tokenizer = processor.tokenizer
    stop_id = tokenizer.convert_tokens_to_ids("<|im_end|>")
    eos_ids = [tid for tid in {tokenizer.eos_token_id, stop_id} if tid is not None and tid >= 0]

    by_mode: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in val_rows:
        if len(by_mode[r["mode"]]) < max_per_mode:
            by_mode[r["mode"]].append(r)

    report: dict[str, Any] = {}
    for mode, rows in sorted(by_mode.items()):
        n = 0
        exact_or_hit = 0
        syntax_ok_cnt = 0
        l2_sum = 0.0
        l2_cnt = 0

        for r in rows:
            msgs = build_chat_messages(r)
            prefix_tail, _ = assistant_prefix_and_completion(r)
            prompt_str = (
                processor.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True)
                + prefix_tail
            ).replace("<think>\n\n</think>\n\n<think>\n\n</think>\n", "<think>\n\n</think>\n")

            rel_imgs = r.get("images") or []
            pil_imgs = [Image.open(data_dir / p).convert("RGB") for p in rel_imgs] if rel_imgs else None
            enc = processor(text=[prompt_str], images=pil_imgs, return_tensors="pt").to(model.device)
            max_new = 3 if mode == "onejev" else 36
            out = model.generate(
                **enc,
                max_new_tokens=max_new,
                do_sample=False,
                eos_token_id=eos_ids,
                pad_token_id=tokenizer.pad_token_id or tokenizer.eos_token_id,
            )
            gen = tokenizer.decode(out[0, enc["input_ids"].shape[1]:], skip_special_tokens=True).strip()
            n += 1
            if mode == "onejev":
                pred_letter = gen[:1].upper()
                syntax_ok_cnt += int(pred_letter in "ABCDE")
                exact_or_hit += int(pred_letter == r["target"].upper())
            else:
                if "»" in gen:
                    gen = gen[: gen.index("»") + 1]
                pred_ril = "«" + gen
                if mode == "vision_ril":
                    sok, hit, l2 = score_visual_grounding(pred_ril, r["target"], r.get("bbox_norm"))
                    syntax_ok_cnt += int(sok)
                    exact_or_hit += int(hit)
                    l2_sum += l2
                    l2_cnt += 1
                else:
                    sok = parse_ril(pred_ril, allow_missing_open=False) is not None
                    syntax_ok_cnt += int(sok)
                    exact_or_hit += int(pred_ril.strip().lower() == r["target"].strip().lower())

        entry: dict[str, Any] = {
            "n": n,
            "acc": round(exact_or_hit / max(1, n), 4),
            "syntax": round(syntax_ok_cnt / max(1, n), 4),
        }
        if l2_cnt > 0:
            entry["mean_l2"] = round(l2_sum / l2_cnt, 4)
        report[mode] = entry
    return report


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--base-model", default="OmniJev/OneJev-0.8B")
    ap.add_argument("--data-dir", type=Path, default=Path("/content/dive_vision_data"))
    ap.add_argument("--out-dir", type=Path, default=Path("/content/dive_vision_ckpt"))
    ap.add_argument("--epochs", type=float, default=2.0)
    ap.add_argument("--batch-size", type=int, default=8)
    ap.add_argument("--grad-accum", type=int, default=8)
    ap.add_argument("--lr", type=float, default=3e-5)
    ap.add_argument("--max-len", type=int, default=896)
    ap.add_argument("--freeze-vision", action="store_true", default=True)
    ap.add_argument("--use-lora", action="store_true", default=False)
    ap.add_argument("--lora-r", type=int, default=32)
    ap.add_argument("--hf-repo", default="")
    args = ap.parse_args()

    os.environ.setdefault("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True")
    t0 = time.time()
    gpu_name = torch.cuda.get_device_name(0)
    cc_major, cc_minor = torch.cuda.get_device_capability(0)
    use_bf16 = torch.cuda.is_bf16_supported() and cc_major >= 8
    use_lora = args.use_lora or (not use_bf16)
    if not use_bf16:
        # Avoid slow per-shape Triton ptxas stalls on Turing sm_75 (T4)
        os.environ["TORCH_COMPILE_DISABLE"] = "1"
        try:
            torch._dynamo.config.disable = True
        except Exception:
            pass
    # LoRA on FP16 GPU loads frozen base weights in FP16 (~1.7 GB) and keeps trainable LoRA+merger in FP32
    # so we skip gradient checkpointing completely (~2.8x faster on T4!).
    load_dtype = torch.bfloat16 if use_bf16 else (torch.float16 if use_lora else torch.float32)
    autocast_dtype = torch.bfloat16 if use_bf16 else torch.float16
    print(
        f"[train_vision] Loading {args.base_model} on {gpu_name} (sm_{cc_major}{cc_minor}, bf16={use_bf16}, lora={use_lora})...",
        flush=True,
    )

    processor = AutoProcessor.from_pretrained(
        args.base_model,
        min_pixels=64 * 28 * 28,
        max_pixels=384 * 256,
        trust_remote_code=True,
    )
    if processor.tokenizer.pad_token_id is None:
        processor.tokenizer.pad_token_id = processor.tokenizer.eos_token_id

    attn_impl = "sdpa"
    if use_bf16:
        try:
            import flash_attn  # noqa: F401
            attn_impl = "flash_attention_2"
        except Exception:
            pass
    print(f"[train_vision] attn_implementation={attn_impl}, load_dtype={load_dtype}", flush=True)

    model = AutoModelForImageTextToText.from_pretrained(
        args.base_model,
        dtype=load_dtype,
        attn_implementation=attn_impl,
        trust_remote_code=True,
    )
    model.config.use_cache = False

    if use_lora:
        from peft import LoraConfig, get_peft_model

        target_mods = [
            "down_proj", "gate_proj", "in_proj_a", "in_proj_b", "in_proj_qkv",
            "in_proj_z", "k_proj", "o_proj", "out_proj", "q_proj", "up_proj", "v_proj",
            "linear_fc1", "linear_fc2",
        ]
        lora_cfg = LoraConfig(
            r=args.lora_r,
            lora_alpha=args.lora_r * 2,
            lora_dropout=0.05,
            target_modules=target_mods,
            bias="none",
        )
        model = get_peft_model(model, lora_cfg)
        model.print_trainable_parameters()
    else:
        if not use_bf16:
            model.gradient_checkpointing_enable()
            if hasattr(model, "enable_input_require_grads"):
                model.enable_input_require_grads()
        if args.freeze_vision:
            frozen, trainable = 0, 0
            for name, param in model.named_parameters():
                # Freeze ViT visual encoder blocks; keep multimodal merger + full LM backbone trainable!
                if "visual" in name and "merger" not in name:
                    param.requires_grad = False
                    frozen += param.numel()
                else:
                    param.requires_grad = True
                    trainable += param.numel()
            print(f"[train_vision] Frozen ViT params={frozen/1e6:.1f}M, Trainable merger+LM params={trainable/1e6:.1f}M", flush=True)

    train_rows = load_jsonl(args.data_dir / "train.jsonl")
    val_rows = load_jsonl(args.data_dir / "val.jsonl")
    print(f"[train_vision] Loaded train={len(train_rows)}, val={len(val_rows)}", flush=True)

    collator = DiveVisionCollator(processor, args.data_dir, max_len=args.max_len)
    sft_out = args.out_dir / "sft"
    sft_out.mkdir(parents=True, exist_ok=True)
    model.to("cuda")

    # Smoke-test 1 mixed batch (text + 1-image + 2-image) before launching full training!
    sample_batch = []
    for want_mode in ("dom_ril", "vision_ril", "stream_ril", "onejev"):
        hit = next((r for r in train_rows if r["mode"] == want_mode), None)
        if hit is not None:
            sample_batch.append(hit)
    if sample_batch:
        probe_inputs = collator(sample_batch)
        print(
            "[train_vision] Mixed-batch preflight shapes:",
            {k: tuple(v.shape) for k, v in probe_inputs.items()},
            flush=True,
        )
        probe_cuda = {k: v.to("cuda") for k, v in probe_inputs.items()}
        ploss = compute_masked_loss(model, probe_cuda, autocast_dtype)
        ploss.backward()
        model.zero_grad(set_to_none=True)
        torch.cuda.empty_cache()
        print(f"[train_vision] Mixed-batch preflight OK! initial_loss={ploss.item():.4f}", flush=True)

    # Pure-PyTorch AMP training loop (eliminates transformers 5.x Trainer sampler/futex stalls!)
    full_epochs = int(math.floor(args.epochs))
    frac_epoch = max(0.0, args.epochs - full_epochs)
    all_mbs: list[list[dict[str, Any]]] = []
    for ep in range(full_epochs):
        all_mbs.extend(build_length_grouped_microbatches(train_rows, args.batch_size, seed=42 + ep))
    if frac_epoch > 1e-3:
        extra_mbs = build_length_grouped_microbatches(train_rows, args.batch_size, seed=42 + full_epochs)
        all_mbs.extend(extra_mbs[: max(1, int(len(extra_mbs) * frac_epoch))])

    total_steps = max(1, len(all_mbs) // args.grad_accum)
    all_mbs = all_mbs[: total_steps * args.grad_accum]
    trainable_params = [p for p in model.parameters() if p.requires_grad]
    optimizer = torch.optim.AdamW(trainable_params, lr=args.lr, weight_decay=0.01)
    scheduler = get_cosine_schedule_with_warmup(
        optimizer,
        num_warmup_steps=min(40, max(5, total_steps // 15)),
        num_training_steps=total_steps,
    )
    scaler = torch.amp.GradScaler("cuda", enabled=not use_bf16)

    print(
        f"[train_vision] Starting pure-PyTorch loop: {total_steps} steps "
        f"({len(all_mbs)} microbatches x bs={args.batch_size}, ga={args.grad_accum}, lr={args.lr})",
        flush=True,
    )
    model.train()
    optimizer.zero_grad(set_to_none=True)
    loop_t0 = time.time()
    step_loss_acc = 0.0
    log_loss_sum = 0.0
    log_steps = 0

    for mb_idx, mb_rows in enumerate(all_mbs):
        batch = {k: v.to("cuda", non_blocking=True) for k, v in collator(mb_rows).items()}
        loss = compute_masked_loss(model, batch, autocast_dtype) / args.grad_accum
        scaler.scale(loss).backward()
        step_loss_acc += float(loss.item())

        if (mb_idx + 1) % args.grad_accum == 0:
            step = (mb_idx + 1) // args.grad_accum
            scaler.unscale_(optimizer)
            torch.nn.utils.clip_grad_norm_(trainable_params, 1.0)
            scaler.step(optimizer)
            scaler.update()
            optimizer.zero_grad(set_to_none=True)
            scheduler.step()

            log_loss_sum += step_loss_acc
            log_steps += 1
            step_loss_acc = 0.0

            if step <= 3 or step % 5 == 0 or step == total_steps:
                elapsed = time.time() - loop_t0
                sec_per_step = elapsed / step
                eta_min = (total_steps - step) * sec_per_step / 60.0
                avg_loss = log_loss_sum / max(1, log_steps)
                lr_now = scheduler.get_last_lr()[0]
                peak_gb = torch.cuda.max_memory_allocated() / 1e9
                print(
                    f"[step {step:4d}/{total_steps}] loss={avg_loss:.4f} | lr={lr_now:.2e} | "
                    f"{sec_per_step:.2f}s/step | ETA={eta_min:.1f}m | peak={peak_gb:.1f}GB",
                    flush=True,
                )
                log_loss_sum = 0.0
                log_steps = 0

            if step % 300 == 0 and step < total_steps:
                vloss = eval_val_loss(model, collator, val_rows, max(1, args.batch_size // 2), autocast_dtype)
                print(f"[eval step {step}] val_loss={vloss:.4f}", flush=True)
                ckpt_step = sft_out / f"checkpoint-{step}"
                model.save_pretrained(str(ckpt_step))

    final_dir = sft_out / "final"
    # Merge LoRA cleanly into a standard Qwen3_5ForConditionalGeneration checkpoint (0% inference overhead!)
    if use_lora and hasattr(model, "merge_and_unload"):
        print("[train_vision] Merging LoRA weights into base Qwen3.5-0.8B checkpoint...", flush=True)
        model = model.merge_and_unload()
    model.config.use_cache = True
    if not use_bf16 and not use_lora:
        model.gradient_checkpointing_disable()
    save_dtype = torch.bfloat16 if use_bf16 else torch.float16
    model = model.to(dtype=save_dtype)
    model.save_pretrained(str(final_dir), safe_serialization=True)
    processor.save_pretrained(str(final_dir))

    print("[train_vision] Running 4-mode held-out evaluation...", flush=True)
    metrics = evaluate_all_modes(model, processor, val_rows, args.data_dir, max_per_mode=160)
    print("[VISION 4-MODE METRICS]", json.dumps(metrics, indent=2), flush=True)
    (args.out_dir / "vision_metrics.json").write_text(json.dumps(metrics, indent=2))
    (args.out_dir / "BEST_MODEL_PATH.txt").write_text(str(final_dir))
    print(f"[train_vision] Finished in {(time.time()-t0)/60:.1f} min -> {final_dir}", flush=True)

    if args.hf_repo:
        try:
            from huggingface_hub import HfApi
            api = HfApi()
            api.create_repo(args.hf_repo, exist_ok=True, private=False)
            api.upload_folder(folder_path=str(final_dir), repo_id=args.hf_repo)
            api.upload_file(
                path_or_fileobj=str(args.out_dir / "vision_metrics.json"),
                path_in_repo="vision_metrics.json",
                repo_id=args.hf_repo,
            )
            print(f"[train_vision] Pushed HF model -> https://huggingface.co/{args.hf_repo}", flush=True)
        except Exception as e:
            print(f"[train_vision] WARN HF model upload failed: {e}", flush=True)


if __name__ == "__main__":
    main()
