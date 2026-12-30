"""End-to-end Colab Pro A100 runner for Dive-Vision-0.8B (Unified Reflex + Vision + OneJev).

Pipeline:
1. Verifies GPU & installs/checks Qwen3.5 multimodal deps (`transformers`, `datasets`, `pillow`, `gguf`)
2. Builds 4-mode multimodal dataset (~45K rows: UIA DOM + Mind2Web + WaveUI + ShowUI + 2-frame DXGI + OneJev)
3. Full-param BF16 SFT of merger+LM on `OmniJev/OneJev-0.8B` (Qwen3.5-0.8B) with `MaskedVlmTrainer`
4. Evaluates all 4 modes on held-out val splits
5. Exports domain-imatrix `Q4_K_M` + `Q5_K_M` GGUFs + `mmproj-Q8_0.gguf` + live `llama-server` smoke test
6. Uploads to `alisharjeell/dive-vision-0.8b` & `alisharjeell/dive-vision-0.8b-gguf`.
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

WORK = Path("/content/dive_vision_src/dive_vision")


def run(cmd: list[str], cwd: Path | None = None) -> None:
    print(">>>", " ".join(cmd), flush=True)
    subprocess.run(cmd, cwd=cwd, check=True)


def main() -> None:
    print("=== GPU CHECK ===", flush=True)
    run(["nvidia-smi"])

    print("=== CHECK PYTHON DEPS ===", flush=True)
    need_install = False
    try:
        import datasets, gguf, huggingface_hub, PIL, sentencepiece, transformers  # noqa: F401
        from transformers import AutoConfig, AutoModelForImageTextToText  # noqa: F401
        AutoConfig.from_pretrained("OmniJev/OneJev-0.8B", trust_remote_code=True)
        print(f"[colab] Deps & qwen3_5 ready (transformers={transformers.__version__}, datasets={datasets.__version__})", flush=True)
    except Exception as e:
        print(f"[colab] Installing/upgrading deps for qwen3_5 ({e})...", flush=True)
        need_install = True
    if need_install:
        run([
            sys.executable, "-m", "pip", "install", "-q", "-U",
            "transformers", "datasets>=3.0.0", "accelerate>=1.0.0",
            "huggingface_hub>=0.28.0", "pillow", "sentencepiece", "gguf", "qwen-vl-utils",
        ])

    hf_token = os.environ.get("HF_TOKEN", "").strip()
    if hf_token:
        from huggingface_hub import login
        login(token=hf_token, add_to_git_credential=False)
        print("[colab] Logged in to Hugging Face Hub.", flush=True)

    data_dir = Path("/content/dive_vision_data")
    ckpt_dir = Path("/content/dive_vision_ckpt")
    gguf_dir = Path("/content/dive_vision_gguf")

    import torch
    vram_gb = torch.cuda.get_device_properties(0).total_memory / (1024**3) if torch.cuda.is_available() else 0
    is_t4_class = vram_gb < 20

    print("=== STEP 1: BUILD 4-MODE MULTIMODAL DATASET ===", flush=True)
    if (data_dir / "train.jsonl").exists() and (data_dir / "val.jsonl").exists() and (data_dir / "imatrix_calib.txt").exists():
        print(f"[colab] Reusing existing dataset in {data_dir}", flush=True)
    else:
        ds_args = (
            [
                "--n-dom-synth", "5000", "--n-mind2web", "3000",
                "--n-waveui", "4800", "--n-showui-desktop", "2400", "--n-showui-web", "1600",
                "--n-stream", "2200", "--n-gh-highlight", "800",
                "--n-onejev-voice", "2200", "--n-onejev-visual", "1800",
            ]
            if is_t4_class
            else [
                "--n-dom-synth", "10000", "--n-mind2web", "5500",
                "--n-waveui", "10000", "--n-showui-desktop", "4500", "--n-showui-web", "3500",
                "--n-stream", "4000", "--n-gh-highlight", "1000",
                "--n-onejev-voice", "3800", "--n-onejev-visual", "3200",
            ]
        )
        run([sys.executable, str(WORK / "build_vision_dataset.py"), "--out-dir", str(data_dir), *ds_args], cwd=WORK)

    print("=== STEP 2: UNIFIED 4-MODE SFT (OmniJev/OneJev-0.8B -> Dive-Vision-0.8B) ===", flush=True)
    os.environ["PYTORCH_CUDA_ALLOC_CONF"] = "expandable_segments:True"
    if vram_gb >= 70:
        bs, ga, epochs, lr, max_len, extra = "16", "4", "2.0", "3e-5", "896", []
    elif vram_gb >= 38:
        bs, ga, epochs, lr, max_len, extra = "8", "8", "2.0", "3e-5", "896", []
    elif vram_gb >= 20:
        bs, ga, epochs, lr, max_len, extra = "4", "16", "2.0", "3e-5", "896", []
    else:
        # T4 16GB Turing: LoRA r=32 (+ full trainable merger), length-grouped, no grad-ckpt -> ~2.9x faster!
        try:
            import peft  # noqa: F401
        except Exception:
            run([sys.executable, "-m", "pip", "install", "-q", "peft"])
        bs, ga, epochs, lr, max_len, extra = "4", "8", "1.0", "1.5e-4", "512", ["--use-lora", "--lora-r", "32"]
    print(
        f"[colab] Detected {vram_gb:.1f} GB VRAM -> bs={bs}, ga={ga}, epochs={epochs}, lr={lr}, max_len={max_len}, extra={extra}",
        flush=True,
    )

    train_cmd = [
        sys.executable, str(WORK / "train_dive_vision.py"),
        "--base-model", "OmniJev/OneJev-0.8B",
        "--data-dir", str(data_dir),
        "--out-dir", str(ckpt_dir),
        "--epochs", epochs,
        "--batch-size", bs,
        "--grad-accum", ga,
        "--lr", lr,
        "--max-len", max_len,
        "--freeze-vision",
        *extra,
    ]
    if hf_token:
        train_cmd.extend(["--hf-repo", "alisharjeell/dive-vision-0.8b"])
    run(train_cmd, cwd=WORK)

    best_model = Path((ckpt_dir / "BEST_MODEL_PATH.txt").read_text().strip())
    print(f"=== STEP 3: DOMAIN-IMATRIX GGUF + MMPROJ EXPORT ({best_model}) ===", flush=True)
    export_cmd = [
        sys.executable, str(WORK / "export_vision_gguf.py"),
        "--model-dir", str(best_model),
        "--calib-file", str(data_dir / "imatrix_calib.txt"),
        "--metrics-file", str(ckpt_dir / "vision_metrics.json"),
        "--sample-img", str(data_dir / "imgs" / "gh_star_00000.jpg"),
        "--out-dir", str(gguf_dir),
    ]
    if hf_token:
        export_cmd.extend(["--hf-repo", "alisharjeell/dive-vision-0.8b-gguf"])
    run(export_cmd, cwd=WORK)

    print("=== DONE! DIVE-VISION-0.8B ARTIFACTS READY ===", flush=True)
    run(["ls", "-lh", str(gguf_dir)])


if __name__ == "__main__":
    main()
