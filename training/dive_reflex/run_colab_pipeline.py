"""End-to-end Colab Pro A100 runner for Dive-Reflex-0.6B:
1. Installs deps (datasets, trl, huggingface_hub, gguf)
2. Builds 95K+ real Mind2Web + multi-OS Parachute DOM/voice/safety/escalation dataset
3. Full-parameter BF16 SFT on Qwen/Qwen3-0.6B + Verifiable-Reward GRPO
4. Domain-imatrix GGUF export (Q4_K_M + Q5_K_M) + pure-CPU llama-bench & GBNF test
5. Uploads checkpoints & GGUFs to Hugging Face Hub (`alisharjeell/dive-reflex-0.6b-gguf`).
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

WORK = Path("/content/dive_reflex_src")


def run(cmd: list[str], cwd: Path | None = None) -> None:
    print(">>>", " ".join(cmd), flush=True)
    subprocess.run(cmd, cwd=cwd, check=True)


def main() -> None:
    print("=== GPU CHECK ===", flush=True)
    run(["nvidia-smi"])

    print("=== INSTALL PYTHON DEPS ===", flush=True)
    try:
        import datasets, gguf, huggingface_hub, sentencepiece, transformers, trl  # noqa: F401
        print(f"[colab] Core deps already installed (transformers={transformers.__version__}, trl={trl.__version__})", flush=True)
    except Exception:
        run([
            sys.executable, "-m", "pip", "install", "-q", "-U",
            "transformers>=4.51.0", "datasets>=3.0.0", "accelerate>=1.0.0",
            "trl>=0.16.0", "huggingface_hub>=0.28.0", "sentencepiece", "gguf",
        ])

    hf_token = os.environ.get("HF_TOKEN", "").strip()
    if hf_token:
        from huggingface_hub import login
        login(token=hf_token, add_to_git_credential=False)
        print("[colab] Logged in to Hugging Face Hub.", flush=True)

    data_dir = Path("/content/dive_reflex_data")
    ckpt_dir = Path("/content/dive_reflex_ckpt")
    gguf_dir = Path("/content/dive_reflex_gguf")

    print("=== STEP 1: BUILD DATASET ===", flush=True)
    if (data_dir / "train.jsonl").exists() and (data_dir / "val.jsonl").exists() and (data_dir / "imatrix_calib.txt").exists():
        print(f"[colab] Reusing existing dataset in {data_dir}!", flush=True)
    else:
        run([
            sys.executable, str(WORK / "build_dataset.py"),
            "--out-dir", str(data_dir),
            "--n-synth", "85000",
            "--n-hf", "6500",
            "--val-size", "3000",
            "--grpo-size", "6000",
        ], cwd=WORK)

    print("=== STEP 2: FULL-PARAM BF16 SFT + GRPO ===", flush=True)
    os.environ["PYTORCH_CUDA_ALLOC_CONF"] = "expandable_segments:True"
    import torch
    vram_gb = torch.cuda.get_device_properties(0).total_memory / (1024**3) if torch.cuda.is_available() else 0
    # MaskedLmHeadTrainer skips prompt lm_head projection (20x less logits VRAM, 3-5x faster!)
    if vram_gb >= 38:
        bs, ga = "32", "4"
    elif vram_gb >= 20:
        bs, ga = "8", "16"
    else:
        bs, ga = "4", "32"
    print(f"[colab] Detected {vram_gb:.1f} GB VRAM -> batch_size={bs}, grad_accum={ga}", flush=True)
    train_cmd = [
        sys.executable, str(WORK / "train_reflex.py"),
        "--base-model", "Qwen/Qwen3-0.6B",
        "--data-dir", str(data_dir),
        "--out-dir", str(ckpt_dir),
        "--epochs", "2.0",
        "--batch-size", bs,
        "--grad-accum", ga,
        "--lr", "5e-5",
        "--max-len", "512",
        "--max-train-rows", "38000",
        "--run-grpo",
        "--grpo-steps", "80",
    ]
    if hf_token:
        train_cmd.extend(["--hf-repo", "alisharjeell/dive-reflex-0.6b"])
    run(train_cmd, cwd=WORK)

    best_model = Path((ckpt_dir / "BEST_MODEL_PATH.txt").read_text().strip())
    print(f"=== STEP 3: DOMAIN-IMATRIX GGUF EXPORT ({best_model}) ===", flush=True)
    export_cmd = [
        sys.executable, str(WORK / "export_gguf.py"),
        "--model-dir", str(best_model),
        "--calib-file", str(data_dir / "imatrix_calib.txt"),
        "--out-dir", str(gguf_dir),
    ]
    if hf_token:
        export_cmd.extend(["--hf-repo", "alisharjeell/dive-reflex-0.6b-gguf"])
    run(export_cmd, cwd=WORK)

    print("=== DONE! ALL ARTIFACTS READY ===", flush=True)
    run(["ls", "-lh", str(gguf_dir)])


if __name__ == "__main__":
    main()
