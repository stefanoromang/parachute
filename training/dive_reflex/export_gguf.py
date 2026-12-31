"""Convert Dive-Reflex-0.6B HF checkpoint to domain-imatrix GGUF (Q4_K_M & Q5_K_M),
benchmark CPU tokens/s + latency with GBNF RIL grammar, and upload to Hugging Face Hub."""

from __future__ import annotations

import argparse
import os
import subprocess
import time
from pathlib import Path

from ril_schema import RIL_GBNF, SYSTEM_PROMPT


def run(cmd: list[str], cwd: Path | None = None) -> str:
    print(">>", " ".join(cmd), flush=True)
    res = subprocess.run(cmd, cwd=cwd, check=True, text=True, capture_output=False)
    return ""


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model-dir", type=Path, required=True)
    ap.add_argument("--calib-file", type=Path, default=Path("/content/dive_reflex_data/imatrix_calib.txt"))
    ap.add_argument("--out-dir", type=Path, default=Path("/content/dive_reflex_gguf"))
    ap.add_argument("--llama-dir", type=Path, default=Path("/content/llama.cpp"))
    ap.add_argument("--hf-repo", default="", help="Optional HF repo for GGUF upload, e.g. alisharjeell/dive-reflex-0.6b-gguf")
    args = ap.parse_args()

    args.out_dir.mkdir(parents=True, exist_ok=True)
    gbnf_path = args.out_dir / "dive_ril.gbnf"
    gbnf_path.write_text(RIL_GBNF.strip() + "\n", encoding="utf-8")

    # 1. Clone & build llama.cpp (CPU build compiles in ~40s vs 10m for CUDA, and 0.6B imatrix runs in ~20s on CPU!)
    if not args.llama_dir.exists():
        run(["git", "clone", "--depth", "1", "https://github.com/ggml-org/llama.cpp.git", str(args.llama_dir)])
    build_dir = args.llama_dir / "build"
    if not (build_dir / "bin" / "llama-quantize").exists():
        run(["cmake", "-B", str(build_dir), "-DGGML_CUDA=OFF", "-DLLAMA_BUILD_TESTS=OFF"], cwd=args.llama_dir)
        run(["cmake", "--build", str(build_dir), "--config", "Release", "-j", "8",
             "--target", "llama-quantize", "llama-imatrix", "llama-cli", "llama-bench"], cwd=args.llama_dir)

    # 2. Convert HF -> F16 GGUF
    f16_gguf = args.out_dir / "dive-reflex-0.6b-f16.gguf"
    run(["python3", str(args.llama_dir / "convert_hf_to_gguf.py"),
         str(args.model_dir), "--outfile", str(f16_gguf), "--outtype", "f16"])

    # 3. Build domain importance matrix on real Parachute UIA+RIL prompts!
    imatrix_path = args.out_dir / "dive-reflex-imatrix.gguf"
    run([str(build_dir / "bin" / "llama-imatrix"),
         "-m", str(f16_gguf),
         "-f", str(args.calib_file),
         "-o", str(imatrix_path),
         "--chunks", "64", "-ngl", "0", "-t", "8"])

    # 4. Quantize Q4_K_M & Q5_K_M with domain imatrix
    q4_gguf = args.out_dir / "dive-reflex-0.6b-Q4_K_M.gguf"
    q5_gguf = args.out_dir / "dive-reflex-0.6b-Q5_K_M.gguf"
    for quant, out_path in [("Q4_K_M", q4_gguf), ("Q5_K_M", q5_gguf)]:
        run([str(build_dir / "bin" / "llama-quantize"),
             "--imatrix", str(imatrix_path),
             str(f16_gguf), str(out_path), quant])

    # 5. Pure-CPU benchmark + GBNF smoke test (-ngl 0!)
    print("\n=== PURE CPU BENCHMARK (Q4_K_M, -ngl 0) ===", flush=True)
    run([str(build_dir / "bin" / "llama-bench"), "-m", str(q4_gguf), "-ngl", "0", "-p", "256", "-n", "16", "-r", "5"])

    smoke_prompt = (
        f"<|im_start|>system\n{SYSTEM_PROMPT}<|im_end|>\n"
        '<|im_start|>user\nSPEECH[partial,w=3]: "open youtube and"\n'
        'WIN: "GitHub — Edge" (msedge.exe) [0,0..1920,1080]\n'
        'TABS: ["*ACTIVE* GitHub", "Docs"]\n'
        'UI (2 nodes, 2 interactive, 8ms):\ne1 btn "Code" @(120,90) [inv]\ne2 edit "Search" @(400,90) [val]<|im_end|>\n'
        "<|im_start|>assistant\n«"
    )
    t0 = time.time()
    try:
        cli_bin = build_dir / "bin" / "llama-completion"
        if not cli_bin.exists():
            cli_bin = build_dir / "bin" / "llama-cli"
        run([str(cli_bin),
             "-m", str(q4_gguf), "-ngl", "0", "-n", "32", "--temp", "0",
             "--grammar-file", str(gbnf_path),
             "-st",
             "-p", smoke_prompt])
        print(f"Smoke test wall time (incl. load): {(time.time()-t0)*1000:.0f} ms", flush=True)
    except Exception as e:
        print(f"[export_gguf] WARN: smoke CLI invocation exited non-zero (GGUF already built): {e}", flush=True)

    # Remove huge F16 file before uploading
    f16_gguf.unlink(missing_ok=True)

    if args.hf_repo:
        from huggingface_hub import HfApi
        api = HfApi()
        api.create_repo(args.hf_repo, exist_ok=True, private=False)
        for p in [q4_gguf, q5_gguf, gbnf_path]:
            api.upload_file(path_or_fileobj=str(p), path_in_repo=p.name, repo_id=args.hf_repo)
        print(f"[export_gguf] Uploaded GGUFs to https://huggingface.co/{args.hf_repo}")


if __name__ == "__main__":
    main()
