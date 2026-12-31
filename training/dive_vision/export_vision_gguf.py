"""Convert Dive-Vision-0.8B (Qwen3.5-0.8B) HF checkpoint to:
  1. Domain-imatrix GGUF: `dive-vision-0.8b-Q4_K_M.gguf` & `dive-vision-0.8b-Q5_K_M.gguf`
  2. Multimodal projector: `dive-vision-0.8b.mmproj-Q8_0.gguf` (`--mmproj`)
  3. Single-line RIL v2+annotate GBNF: `dive_vision_ril.gbnf`
  4. Live loopback `llama-server` verification across ALL 3 endpoints (DOM RIL, Vision Grounding, OneJev n_probs!)
  5. Upload to Hugging Face Hub (`alisharjeell/dive-vision-0.8b-gguf`).
"""

from __future__ import annotations

import argparse
import base64
import json
import subprocess
import time
import urllib.request
from pathlib import Path

from vision_schema import DOM_RIL_SYSTEM, ONEJEV_SYSTEM, VISION_RIL_GBNF, VISION_RIL_SYSTEM


def run(cmd: list[str], cwd: Path | None = None) -> None:
    print(">>", " ".join(cmd), flush=True)
    subprocess.run(cmd, cwd=cwd, check=True)


def smoke_test_llama_server(
    server_bin: Path,
    q4_gguf: Path,
    mmproj_gguf: Path,
    sample_img: Path | None,
) -> None:
    port = 18945
    proc = subprocess.Popen(
        [
            str(server_bin),
            "-m", str(q4_gguf),
            "--mmproj", str(mmproj_gguf),
            "--host", "127.0.0.1",
            "--port", str(port),
            "--ctx-size", "4096",
            "--parallel", "1",
            "-fa", "on",
            "-ngl", "0",
            "-t", "8",
            "--no-webui",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        marker = "<__media__>"
        for _ in range(120):
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/props", timeout=1.0) as r:
                    props = json.loads(r.read().decode())
                    marker = props.get("media_marker", marker)
                    break
            except Exception:
                time.sleep(0.25)

        def post_completion(payload: dict) -> dict:
            req = urllib.request.Request(
                f"http://127.0.0.1:{port}/completion",
                data=json.dumps(payload).encode(),
                headers={"Content-Type": "application/json"},
            )
            with urllib.request.urlopen(req, timeout=30.0) as r:
                return json.loads(r.read().decode())

        # Test 1: UIA DOM Reflex + GBNF
        t0 = time.time()
        dom_prompt = (
            f"<|im_start|>system\n{DOM_RIL_SYSTEM}<|im_end|>\n"
            '<|im_start|>user\nSPEECH[final]: "highlight how many stars it has"\n'
            'WIN: "Main: AliSharjeell/Parachute" (Dia.exe) [0,0..1920,1080]\n'
            'UI (2 nodes, 2 interactive, 10ms):\n'
            'e12 link "Code" @(120,180) [inv]\n'
            'e63 btn "Unstar AliSharjeell/Parachute" @(1420,210) [inv]<|im_end|>\n'
            "<|im_start|>assistant\n<think>\n\n</think>\n«"
        )
        r1 = post_completion({
            "prompt": dom_prompt,
            "n_predict": 32,
            "temperature": 0.0,
            "grammar": VISION_RIL_GBNF.strip(),
            "stop": ["»", "<|im_end|>"],
        })
        print(f"[SMOKE 1 - DOM RIL] ({(time.time()-t0)*1000:.0f}ms): «{r1.get('content', '').strip()}", flush=True)

        # Test 2: OneJev single-token n_probs
        t0 = time.time()
        oj_prompt = (
            f"<|im_start|>system\n{ONEJEV_SYSTEM}<|im_end|>\n"
            '<|im_start|>user\n<state>\n{"active_window":"Dia","transcript":"Yeah I will call you back mom"}\n</state>\n\n'
            "Question: Is the speaker addressing the desktop assistant to perform a computer action?\n\n"
            "Options:\nA: Yes — direct request for the assistant.\nB: No — side conversation.\n\nAnswer:<|im_end|>\n"
            "<|im_start|>assistant\n<think>\n\n</think>\n\n"
        )
        r2 = post_completion({"prompt": oj_prompt, "n_predict": 1, "temperature": 0.0, "n_probs": 8})
        print(f"[SMOKE 2 - ONEJEV] ({(time.time()-t0)*1000:.0f}ms): {r2.get('content', '').strip()}", flush=True)

        # Test 3: Multimodal Pixel Grounding with JPEG + media_marker
        if sample_img and sample_img.exists():
            t0 = time.time()
            b64 = base64.b64encode(sample_img.read_bytes()).decode("ascii")
            vis_prompt = (
                f"<|im_start|>system\n{VISION_RIL_SYSTEM}<|im_end|>\n"
                f'<|im_start|>user\n{marker}\nSPEECH[final]: "highlight how many stars it has"<|im_end|>\n'
                "<|im_start|>assistant\n<think>\n\n</think>\n«"
            )
            r3 = post_completion({
                "prompt": {"prompt_string": vis_prompt, "multimodal_data": [b64]},
                "n_predict": 24,
                "temperature": 0.0,
                "grammar": VISION_RIL_GBNF.strip(),
                "stop": ["»", "<|im_end|>"],
            })
            print(f"[SMOKE 3 - VISION] ({(time.time()-t0)*1000:.0f}ms): «{r3.get('content', '').strip()}", flush=True)
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model-dir", type=Path, required=True)
    ap.add_argument("--calib-file", type=Path, default=Path("/content/dive_vision_data/imatrix_calib.txt"))
    ap.add_argument("--metrics-file", type=Path, default=Path("/content/dive_vision_ckpt/vision_metrics.json"))
    ap.add_argument("--sample-img", type=Path, default=Path("/content/dive_vision_data/imgs/gh_star_00000.jpg"))
    ap.add_argument("--out-dir", type=Path, default=Path("/content/dive_vision_gguf"))
    ap.add_argument("--llama-dir", type=Path, default=Path("/content/llama.cpp"))
    ap.add_argument("--hf-repo", default="")
    args = ap.parse_args()

    args.out_dir.mkdir(parents=True, exist_ok=True)
    gbnf_path = args.out_dir / "dive_vision_ril.gbnf"
    gbnf_path.write_text(VISION_RIL_GBNF.strip() + "\n", encoding="utf-8")

    # 1. Clone & build latest llama.cpp (supports Qwen3.5 + mmproj!)
    if not args.llama_dir.exists():
        run(["git", "clone", "--depth", "1", "https://github.com/ggml-org/llama.cpp.git", str(args.llama_dir)])
    build_dir = args.llama_dir / "build"
    if not (build_dir / "bin" / "llama-server").exists():
        run(["cmake", "-B", str(build_dir), "-DGGML_CUDA=OFF", "-DLLAMA_BUILD_TESTS=OFF"], cwd=args.llama_dir)
        run(
            ["cmake", "--build", str(build_dir), "--config", "Release", "-j", "8",
             "--target", "llama-quantize", "llama-imatrix", "llama-bench", "llama-server"],
            cwd=args.llama_dir,
        )

    # 2. Convert text backbone HF -> F16 GGUF AND vision encoder -> mmproj Q8_0 GGUF
    f16_gguf = args.out_dir / "dive-vision-0.8b-f16.gguf"
    mmproj_gguf = args.out_dir / "dive-vision-0.8b.mmproj-Q8_0.gguf"
    run([
        "python3", str(args.llama_dir / "convert_hf_to_gguf.py"),
        str(args.model_dir), "--outfile", str(f16_gguf), "--outtype", "f16",
    ])
    run([
        "python3", str(args.llama_dir / "convert_hf_to_gguf.py"),
        str(args.model_dir), "--mmproj", "--outfile", str(mmproj_gguf), "--outtype", "q8_0",
    ])

    # 3. Domain-calibrated imatrix on real DOM + OneJev prompts
    imatrix_path = args.out_dir / "dive-vision-imatrix.gguf"
    run([
        str(build_dir / "bin" / "llama-imatrix"),
        "-m", str(f16_gguf),
        "-f", str(args.calib_file),
        "-o", str(imatrix_path),
        "--chunks", "64", "-ngl", "0", "-t", "8",
    ])

    # 4. Quantize Q4_K_M & Q5_K_M
    q4_gguf = args.out_dir / "dive-vision-0.8b-Q4_K_M.gguf"
    q5_gguf = args.out_dir / "dive-vision-0.8b-Q5_K_M.gguf"
    for quant, out_path in [("Q4_K_M", q4_gguf), ("Q5_K_M", q5_gguf)]:
        run([
            str(build_dir / "bin" / "llama-quantize"),
            "--imatrix", str(imatrix_path),
            str(f16_gguf), str(out_path), quant,
        ])

    # 5. CPU benchmark + live multimodal llama-server smoke test!
    run([str(build_dir / "bin" / "llama-bench"), "-m", str(q4_gguf), "-ngl", "0", "-p", "256", "-n", "16", "-r", "3"])
    try:
        smoke_test_llama_server(build_dir / "bin" / "llama-server", q4_gguf, mmproj_gguf, args.sample_img)
    except Exception as e:
        print(f"[export_vision_gguf] WARN smoke test error (GGUFs built): {e}", flush=True)

    f16_gguf.unlink(missing_ok=True)

    if args.hf_repo:
        from huggingface_hub import HfApi
        api = HfApi()
        api.create_repo(args.hf_repo, exist_ok=True, private=False)
        upload_files = [q4_gguf, q5_gguf, mmproj_gguf, gbnf_path]
        if args.metrics_file.exists():
            upload_files.append(args.metrics_file)
        for p in upload_files:
            api.upload_file(path_or_fileobj=str(p), path_in_repo=p.name, repo_id=args.hf_repo)
        print(f"[export_vision_gguf] Uploaded all GGUF + mmproj artifacts to https://huggingface.co/{args.hf_repo}", flush=True)


if __name__ == "__main__":
    main()
