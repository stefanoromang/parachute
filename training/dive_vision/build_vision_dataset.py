"""Unified 4-mode multimodal dataset builder for Dive-Vision-0.8B (Qwen3.5-0.8B).

Combines FOUR complementary datasets on Colab SSD (`/content/dive_vision_data`):
  1. Mode A (dom_ril)   : UIA DOM Reflex (reuses Dive-Reflex synthetic + Mind2Web + real-trace hardening)
  2. Mode B (vision_ril): Real Desktop/Web Screenshots (agentsea/wave-ui, showlab/ShowUI-desktop,
                          showlab/ShowUI-web) + synthetic GitHub/Badge highlight scenes (0..1000 coords)
  3. Mode C (stream_ril): 2-Frame DXGI Motion & Game Control (Tetris, 2048, Paint fill, loading->ready)
  4. Mode D (onejev)    : OneJev `qev-labels-v2` single-letter voice-aside/nav gating & visual verification

Every image is pre-resized to max edge 384px and saved as crisp JPEG on local SSD so
A100 training runs at 100% GPU utilization with ~96-160 visual tokens per frame!
"""

from __future__ import annotations

import argparse
import io
import json
import random
import sys
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageFont

# Allow importing our proven Dive-Reflex DOM/Mind2Web generators
SCRIPT_DIR = Path(__file__).resolve().parent
REFLEX_DIR = SCRIPT_DIR.parent / "dive_reflex"
if REFLEX_DIR.exists():
    sys.path.insert(0, str(REFLEX_DIR))

from vision_schema import DOM_RIL_SYSTEM, ONEJEV_SYSTEM, STREAM_RIL_SYSTEM, VISION_RIL_SYSTEM


def save_resized_jpeg(img: Image.Image, out_path: Path, max_edge: int = 384) -> tuple[int, int]:
    if img.mode != "RGB":
        img = img.convert("RGB")
    w, h = img.size
    if max(w, h) > max_edge:
        scale = max_edge / float(max(w, h))
        nw = max(28, int(round(w * scale / 28.0) * 28))
        nh = max(28, int(round(h * scale / 28.0) * 28))
        img = img.resize((nw, nh), Image.Resampling.BICUBIC)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path, format="JPEG", quality=88)
    return img.size


def clamp_1000(v: float) -> int:
    return max(0, min(1000, int(round(v))))


def make_ril_row(
    mode: str,
    category: str,
    system: str,
    user_text: str,
    ril_target: str,
    images: list[str] | None = None,
    bbox_norm: list[int] | None = None,
) -> dict[str, Any]:
    assert ril_target.startswith("«") and ril_target.endswith("»"), ril_target
    row: dict[str, Any] = {
        "mode": mode,
        "category": category,
        "system": system,
        "user": user_text,
        "target": ril_target,
        "images": images or [],
    }
    if bbox_norm is not None:
        row["bbox_norm"] = bbox_norm
    return row


def make_onejev_row(
    category: str,
    state_obj: dict[str, Any],
    instructions: str,
    options: list[tuple[str, str]],
    gold_letter: str,
    images: list[str] | None = None,
) -> dict[str, Any]:
    """Formats EXACT `crates/parachute-providers/src/onejev.rs` qev-labels-v2 prompt!"""
    state_json = json.dumps(state_obj, indent=2, ensure_ascii=False)
    lines = [f"<state>\n{state_json}\n</state>\n", f"Question: {instructions}\n", "Options:"]
    for letter, desc in options:
        lines.append(f"{letter}: {desc}")
    lines.append("\nAnswer:")
    user_text = "\n".join(lines)
    return {
        "mode": "onejev",
        "category": category,
        "system": ONEJEV_SYSTEM,
        "user": user_text,
        "target": gold_letter,
        "images": images or [],
    }


# ---------------------------------------------------------------------------
# Mode A: UIA DOM Reflex + Real-Trace Hardening
# ---------------------------------------------------------------------------

def build_real_trace_hardening_rows(rng: random.Random, n: int = 1600) -> list[dict[str, Any]]:
    """Explicitly trains away every real failure observed in Ali's live Windows traces!"""
    rows: list[dict[str, Any]] = []
    repos = ["Parachute", "OpenBUA", "LocalJarvis", "FlashCUA", "SkydiveRS", "RuneUI"]
    owners = ["AliSharjeell", "vercel", "ggml-org", "openai", "anthropics"]
    channels = ["MrBeast", "MKBHD", "Fireship", "Veritasium", "3Blue1Brown", "LinusTechTips"]
    apps = ["Docs", "Notepad", "WhatsApp", "Slack", "Notion"]

    for i in range(n):
        kind = i % 5
        if kind == 0:
            # 1. Highlight-only on GitHub Star/Unstar button -> MUST annotate!, NEVER click!
            owner = rng.choice(owners)
            repo = rng.choice(repos)
            stars = rng.randint(12, 94000)
            eid = f"e{rng.randint(10, 68)}"
            state_lbl = rng.choice([f"Unstar {owner}/{repo}", f"Starred ({stars})", f"Star {owner}/{repo}"])
            speech = rng.choice([
                "highlight how many stars it has",
                "Yeah, highlight how many stars it has.",
                "I told you to highlight and not click.",
                "show me where the star count is without clicking",
                "point out the stars button don't click it",
            ])
            dom = (
                f'SPEECH[final]: "{speech}"\n'
                f'WIN: "Main: {owner}/{repo}" (Dia.exe) [0,0..1920,1080]\n'
                f'TABS: ["*ACTIVE* {owner}/{repo}"]\n'
                f'UI (4 nodes, 4 interactive, 12ms):\n'
                f'e12 link "Code" @(120,180) [inv]\n'
                f'e24 link "Issues" @(220,180) [inv]\n'
                f'{eid} btn "{state_lbl}" @(1420,210) [inv]\n'
                f'e70 btn "Code" @(1540,290) [exp]'
            )
            rows.append(make_ril_row("dom_ril", "hard_highlight_no_click", DOM_RIL_SYSTEM, dom, f"«annotate!{eid}»"))

        elif kind == 1:
            # 2. Multi-step workflow ("search MrBeast, go to most popular video, copy link and paste in docs")
            # -> MUST escalate!plan to cloud planner, NEVER click random homepage element!
            ch = rng.choice(channels)
            dest = rng.choice(apps)
            speech = rng.choice([
                f"Search {ch} and go to his most popular video then copy the link and paste it in {dest}",
                f"just copy the link of {ch}'s most popular video and paste it in {dest}",
                f"find {ch} latest video copy url and send it in {dest}",
                f"Open {dest} and write a summary of {ch}'s channel",
            ])
            dom = (
                f'SPEECH[final]: "{speech}"\n'
                f'WIN: "Main: (2) YouTube" (Dia.exe) [0,0..1920,1080]\n'
                f'TABS: ["*ACTIVE* (2) YouTube", "Untitled document"]\n'
                f'UI (4 nodes, 4 interactive, 14ms):\n'
                f'e7 edit "Search" @(800,90) [val]\n'
                f'e10 btn "Copy link" @(1580,55) [inv]\n'
                f'e21 link "Home" @(80,220) [inv]\n'
                f'e22 link "Shorts" @(80,270) [inv]'
            )
            rows.append(
                make_ril_row("dom_ril", "hard_multistep_escalate", DOM_RIL_SYSTEM, dom, '«escalate!plan,"multi_step"»')
            )

        elif kind == 2:
            # 3. Conversational complaint / zero-target speech -> MUST escalate!plan or noop, NEVER random click!
            speech = rng.choice([
                "Bro, it's literally there.",
                "No bro star it back",
                "Why did you paste youtube.com?",
                "Wait what are you doing?",
                "Bro fast I want to win",
            ])
            dom = (
                f'SPEECH[final]: "{speech}"\n'
                f'WIN: "Main: Google Chrome" (chrome.exe) [0,0..1920,1080]\n'
                f'UI (3 nodes, 3 interactive, 10ms):\n'
                f'e3 btn "Back" @(40,55) [inv]\n'
                f'e6 btn "Reload" @(95,55) [inv]\n'
                f'e10 btn "Copy link" @(1550,55) [inv]'
            )
            rows.append(
                make_ril_row("dom_ril", "hard_conversational_escalate", DOM_RIL_SYSTEM, dom, '«escalate!plan,"clarify"»')
            )

        elif kind == 3:
            # 4. DOM-blind canvas/game (0 interactive game controls) -> escalate!vision
            game = rng.choice(["Tetris", "2048", "MS Paint", "Excalidraw", "Figma"])
            speech = rng.choice([
                f"play {game}",
                f"draw a house in {game}",
                f"highlight the score in {game}",
                "move the falling block left",
            ])
            dom = (
                f'SPEECH[final]: "{speech}"\n'
                f'WIN: "Main: {game}" (Dia.exe) [0,0..1920,1080]\n'
                f'UI (2 nodes, 0 interactive, 8ms):\n'
                f'e30 doc "" @(960,540)\n'
                f'e31 img "" @(960,540)'
            )
            rows.append(
                make_ril_row("dom_ril", "hard_canvas_vision", DOM_RIL_SYSTEM, dom, '«escalate!vision,"canvas_no_dom"»')
            )

        else:
            # 5. Clean single-step arrow / media / playback / star-explicit commands
            key_map = [
                ("move left", "left"),
                ("go right", "right"),
                ("rotate up", "up"),
                ("drop down", "down"),
                ("hard drop", "space"),
                ("press escape", "escape"),
                ("press enter", "enter"),
                ("undo", "ctrl+z"),
                ("copy that", "ctrl+c"),
                ("paste it", "ctrl+v"),
            ]
            speech, key = rng.choice(key_map)
            dom = (
                f'SPEECH[final]: "{speech}"\n'
                f'WIN: "Main: Game" (Dia.exe) [0,0..1920,1080]\n'
                f'UI (2 nodes, 2 interactive, 9ms):\n'
                f'e4 btn "Reload" @(95,55) [inv]\n'
                f'e12 doc "Game" @(960,540)'
            )
            rows.append(make_ril_row("dom_ril", "hard_clean_hotkey", DOM_RIL_SYSTEM, dom, f"«key!{key}»"))
    return rows


def build_dom_ril_rows(rng: random.Random, n_synth: int = 10000, n_mind2web: int = 5500) -> tuple[list[dict], list[dict]]:
    rows: list[dict] = []
    val_rows: list[dict] = []
    import build_dataset as reflex_ds  # type: ignore

    weighted_gens = [
        (reflex_ds.gen_open_or_switch, 15),
        (reflex_ds.gen_url_fastpath, 10),
        (reflex_ds.gen_open_app, 8),
        (reflex_ds.gen_dom_click_or_toggle, 20),
        (reflex_ds.gen_overlay_priority, 10),
        (reflex_ds.gen_type_and_search, 14),
        (reflex_ds.gen_whatsapp_contact, 6),
        (reflex_ds.gen_scroll_or_hotkey, 11),
        (reflex_ds.gen_sandbox_batch, 4),
        (reflex_ds.gen_consequential_confirm, 10),
        (reflex_ds.gen_wait_speech_or_noop_or_stop, 13),
        (reflex_ds.gen_mid_sentence_correction, 6),
        (reflex_ds.gen_app_control, 4),
        (reflex_ds.gen_find_or_escalate, 14),
    ]
    gens = [g for g, _ in weighted_gens]
    weights = [w for _, w in weighted_gens]

    print(f"[build_vision] Generating {n_synth} Dive-Reflex synthetic DOM rows...", flush=True)
    for _ in range(n_synth):
        r = rng.choices(gens, weights=weights, k=1)[0](rng)
        rows.append(
            make_ril_row(
                "dom_ril",
                f"dom_{r['category']}",
                DOM_RIL_SYSTEM,
                r["messages"][1]["content"],
                r["messages"][2]["content"],
            )
        )

    if n_mind2web > 0:
        print(f"[build_vision] Loading up to {n_mind2web} real Multimodal-Mind2Web DOM rows...", flush=True)
        hf_rows = reflex_ds.load_hf_mind2web_samples(n_mind2web, 42)
        for r in hf_rows:
            rows.append(
                make_ril_row(
                    "dom_ril",
                    "dom_hf_mind2web",
                    DOM_RIL_SYSTEM,
                    r["messages"][1]["content"],
                    r["messages"][2]["content"],
                )
            )

    hard = build_real_trace_hardening_rows(rng, n=1800)
    rows.extend(hard)
    rng.shuffle(rows)
    n_val = min(500, max(100, len(rows) // 25))
    val_rows = rows[:n_val]
    return rows[n_val:], val_rows


# ---------------------------------------------------------------------------
# Mode B: Real Desktop & Web Pixel Grounding (WaveUI + ShowUI) + PIL Highlights
# ---------------------------------------------------------------------------

def decode_pil_image(obj: Any) -> Image.Image | None:
    if obj is None:
        return None
    if isinstance(obj, Image.Image):
        return obj
    if isinstance(obj, dict) and obj.get("bytes"):
        return Image.open(io.BytesIO(obj["bytes"]))
    if isinstance(obj, (bytes, bytearray)):
        return Image.open(io.BytesIO(obj))
    return None


def load_real_gui_grounding(
    rng: random.Random,
    img_dir: Path,
    n_waveui: int = 10000,
    n_showui_desktop: int = 4500,
    n_showui_web: int = 3500,
) -> tuple[list[dict], list[dict], list[tuple[str, str]]]:
    """Downloads & pre-resizes real desktop/web GUI grounding screenshots.
    Also returns a pool of `(img_path, description)` for Mode D visual verification overlays!
    """
    train_rows: list[dict] = []
    val_rows: list[dict] = []
    bg_pool: list[tuple[str, str]] = []
    if n_waveui <= 0 and n_showui_desktop <= 0 and n_showui_web <= 0:
        return train_rows, val_rows, bg_pool
    from datasets import load_dataset
    img_idx = 0

    def add_sample(
        pil_img: Image.Image,
        instruction: str,
        cx_norm: int,
        cy_norm: int,
        bbox_norm: list[int],
        source_cat: str,
        is_val: bool,
        expectation: str = "",
    ) -> None:
        nonlocal img_idx
        inst = " ".join(str(instruction or "").split()).strip()
        if not inst or len(inst) > 160:
            return
        img_idx += 1
        rel = f"imgs/{source_cat}_{img_idx:06d}.jpg"
        save_resized_jpeg(pil_img, img_dir / rel, max_edge=384)
        if len(bg_pool) < 1800 and not is_val:
            bg_pool.append((rel, expectation or inst))

        # 12% of samples teach visual highlight ("highlight / show me where X is") -> annotate!x,y NEVER click!
        if (img_idx % 9) == 0:
            prompt_tpl = rng.choice([
                f'SPEECH[final]: "highlight {inst}"',
                f'SPEECH[final]: "show me where {inst} is without clicking"',
                f'SPEECH[final]: "point to {inst}"',
            ])
            target = f"«annotate!{cx_norm},{cy_norm}»"
            cat = f"{source_cat}_highlight"
        else:
            prompt_tpl = rng.choice([
                f'SPEECH[final]: "click {inst}"',
                f'SPEECH[final]: "{inst}"',
                f'SPEECH[final]: "press {inst}"',
            ])
            target = f"«click!{cx_norm},{cy_norm}»"
            cat = source_cat

        row = make_ril_row(
            "vision_ril",
            cat,
            VISION_RIL_SYSTEM,
            f"<image>\n{prompt_tpl}",
            target,
            images=[rel],
            bbox_norm=bbox_norm,
        )
        if is_val:
            val_rows.append(row)
        else:
            train_rows.append(row)

    # 1. agentsea/wave-ui (streaming so we only download needed shards!)
    if n_waveui > 0:
        print(f"[build_vision] Streaming agentsea/wave-ui (target {n_waveui} train + 300 val)...", flush=True)
        for split, limit, is_val in [("train", n_waveui, False), ("validation", 300, True)]:
            try:
                ds = load_dataset("agentsea/wave-ui", split=split, streaming=True)
                count = 0
                for item in ds:
                    if count >= limit:
                        break
                    pil = decode_pil_image(item.get("image"))
                    bbox = item.get("bbox")
                    res = item.get("resolution")
                    if pil is None or not bbox or len(bbox) != 4:
                        continue
                    w = float(res[0]) if res and len(res) >= 2 and res[0] else float(pil.size[0])
                    h = float(res[1]) if res and len(res) >= 2 and res[1] else float(pil.size[1])
                    if w <= 1 or h <= 1:
                        continue
                    x1, y1, x2, y2 = [float(c) for c in bbox]
                    # Handle either pixel coords or [0,1] normalized coords safely
                    if max(x1, y1, x2, y2) <= 1.05:
                        nx1, ny1, nx2, ny2 = [clamp_1000(c * 1000.0) for c in (x1, y1, x2, y2)]
                    else:
                        nx1, ny1 = clamp_1000(x1 / w * 1000.0), clamp_1000(y1 / h * 1000.0)
                        nx2, ny2 = clamp_1000(x2 / w * 1000.0), clamp_1000(y2 / h * 1000.0)
                    if nx2 <= nx1 or ny2 <= ny1:
                        continue
                    cx, cy = (nx1 + nx2) // 2, (ny1 + ny2) // 2
                    inst = item.get("instruction") or item.get("name") or item.get("description") or ""
                    add_sample(
                        pil, inst, cx, cy, [nx1, ny1, nx2, ny2],
                        "waveui", is_val, expectation=str(item.get("expectation") or ""),
                    )
                    count += 1
                    if count % 2500 == 0:
                        print(f"  [wave-ui {split}] {count}/{limit}", flush=True)
            except Exception as e:
                print(f"[build_vision] WARN wave-ui {split} failed: {e}", flush=True)

    # 2. showlab/ShowUI-desktop & showlab/ShowUI-web
    for ds_name, limit, tag in [
        ("showlab/ShowUI-desktop", n_showui_desktop, "showui_desk"),
        ("showlab/ShowUI-web", n_showui_web, "showui_web"),
    ]:
        if limit <= 0:
            continue
        print(f"[build_vision] Streaming {ds_name} (target {limit})...", flush=True)
        try:
            ds = load_dataset(ds_name, split="train", streaming=True)
            count = 0
            for item in ds:
                if count >= limit + 150:
                    break
                pil = decode_pil_image(item.get("image"))
                if pil is None:
                    continue
                bbox = item.get("bbox")
                pt = item.get("point")
                if bbox and len(bbox) == 4:
                    vals = [float(c) for c in bbox]
                    if max(vals) <= 1.05:
                        nx1, ny1, nx2, ny2 = [clamp_1000(c * 1000.0) for c in vals]
                    else:
                        w, h = float(pil.size[0]), float(pil.size[1])
                        nx1, ny1 = clamp_1000(vals[0] / w * 1000.0), clamp_1000(vals[1] / h * 1000.0)
                        nx2, ny2 = clamp_1000(vals[2] / w * 1000.0), clamp_1000(vals[3] / h * 1000.0)
                    cx, cy = (nx1 + nx2) // 2, (ny1 + ny2) // 2
                elif pt and len(pt) == 2:
                    px, py = float(pt[0]), float(pt[1])
                    if max(px, py) <= 1.05:
                        cx, cy = clamp_1000(px * 1000.0), clamp_1000(py * 1000.0)
                    else:
                        cx = clamp_1000(px / max(1.0, float(pil.size[0])) * 1000.0)
                        cy = clamp_1000(py / max(1.0, float(pil.size[1])) * 1000.0)
                    nx1, ny1, nx2, ny2 = max(0, cx - 30), max(0, cy - 20), min(1000, cx + 30), min(1000, cy + 20)
                else:
                    continue
                inst = item.get("instruction") or ""
                is_val = count >= limit
                add_sample(pil, inst, cx, cy, [nx1, ny1, nx2, ny2], tag, is_val)
                count += 1
                if count % 1500 == 0:
                    print(f"  [{tag}] {count}/{limit}", flush=True)
        except Exception as e:
            print(f"[build_vision] WARN {ds_name} failed: {e}", flush=True)

    return train_rows, val_rows, bg_pool


# ---------------------------------------------------------------------------
# Mode C: Synthesized 2-Frame DXGI Motion, Games & Visual Badge Highlighting
# ---------------------------------------------------------------------------

def render_tetris_pair(rng: random.Random) -> tuple[Image.Image, Image.Image, str, str]:
    """Renders 2 consecutive 384x216 Tetris frames showing a falling piece + target gap."""
    w, h = 384, 216
    cols, rows_n = 10, 14
    cell = 13
    ox = (w - cols * cell) // 2
    oy = 18

    gap_col = rng.randint(1, cols - 2)
    cur_col = rng.randint(1, cols - 2)
    cur_row = rng.randint(2, 6)
    piece_color = rng.choice([(56, 189, 248), (250, 204, 21), (168, 85, 247), (74, 222, 128), (248, 113, 113)])

    def draw_board(piece_r: int) -> Image.Image:
        img = Image.new("RGB", (w, h), (13, 17, 23))
        d = ImageDraw.Draw(img)
        d.rectangle([ox - 2, oy - 2, ox + cols * cell + 2, oy + rows_n * cell + 2], outline=(70, 80, 96), width=2)
        # Bottom stack with a clear vertical gap at `gap_col`
        for r in range(rows_n - 3, rows_n):
            for c in range(cols):
                if c == gap_col:
                    continue
                x0, y0 = ox + c * cell + 1, oy + r * cell + 1
                d.rectangle([x0, y0, x0 + cell - 2, y0 + cell - 2], fill=(55, 65, 81), outline=(90, 100, 116))
        # Falling 2-cell vertical block at (cur_col, piece_r)
        for dr in (0, 1):
            x0, y0 = ox + cur_col * cell + 1, oy + (piece_r + dr) * cell + 1
            d.rectangle([x0, y0, x0 + cell - 2, y0 + cell - 2], fill=piece_color, outline=(255, 255, 255))
        d.text((14, 14), "TETRIS", fill=(220, 226, 236))
        d.text((14, 32), f"SCORE {rng.randint(100, 9500)}", fill=(148, 163, 184))
        return img

    f1 = draw_board(cur_row - 1)
    f2 = draw_board(cur_row)
    if cur_col > gap_col:
        action = "«key!left»"
    elif cur_col < gap_col:
        action = "«key!right»"
    else:
        action = "«key!space»"
    goal = rng.choice([
        "Play Tetris and line up the falling block into the open gap",
        "move the falling Tetris piece into the gap",
        "keep playing Tetris",
    ])
    return f1, f2, goal, action


def render_github_star_scene(rng: random.Random) -> tuple[Image.Image, str, int, int, list[int]]:
    """Renders a realistic dark/light GitHub repo header with a visual Star badge (`★ 613`)."""
    w, h = 384, 216
    dark = rng.random() < 0.7
    bg = (13, 17, 23) if dark else (255, 255, 255)
    fg = (240, 246, 252) if dark else (31, 35, 40)
    border = (48, 54, 61) if dark else (208, 215, 222)
    pill_bg = (33, 38, 45) if dark else (246, 248, 250)

    img = Image.new("RGB", (w, h), bg)
    d = ImageDraw.Draw(img)
    owner = rng.choice(["AliSharjeell", "ggml-org", "openai", "rust-lang"])
    repo = rng.choice(["Parachute", "llama.cpp", "OpenBUA", "rune"])
    stars = rng.choice([12, 87, 613, 1420, 9840, 42100])
    d.rectangle([0, 0, w, 34], fill=(22, 27, 34) if dark else (246, 248, 250))
    d.text((14, 11), f"{owner} / {repo}", fill=fg)

    # Action bar: Watch | Fork | Starred <count>
    bx = rng.randint(255, 305)
    by = rng.randint(46, 78)
    bw, bh = 68, 22
    d.rounded_rectangle([bx - 130, by, bx - 74, by + bh], radius=5, fill=pill_bg, outline=border)
    d.text((bx - 122, by + 5), "Watch 5", fill=fg)
    d.rounded_rectangle([bx - 68, by, bx - 8, by + bh], radius=5, fill=pill_bg, outline=border)
    d.text((bx - 60, by + 5), "Fork 34", fill=fg)
    d.rounded_rectangle([bx, by, bx + bw, by + bh], radius=5, fill=pill_bg, outline=(250, 204, 21))
    d.text((bx + 7, by + 5), f"* {stars}", fill=(250, 204, 21) if dark else (154, 103, 0))

    # Code table rows below
    for row_i in range(4):
        ry = by + 38 + row_i * 22
        d.line([(16, ry), (w - 16, ry)], fill=border)
        d.text((22, ry + 5), rng.choice(["crates/", "README.md", "Cargo.toml", "docs/DIVE5.md"]), fill=fg)

    nx1, ny1 = clamp_1000(bx / w * 1000), clamp_1000(by / h * 1000)
    nx2, ny2 = clamp_1000((bx + bw) / w * 1000), clamp_1000((by + bh) / h * 1000)
    cx, cy = (nx1 + nx2) // 2, (ny1 + ny2) // 2
    speech = rng.choice([
        "highlight how many stars it has",
        "show me the star count without clicking",
        "highlight the stars on this repo",
        "I told you to highlight the star count and not click",
    ])
    return img, speech, cx, cy, [nx1, ny1, nx2, ny2]


def render_loading_vs_ready_pair(rng: random.Random) -> tuple[Image.Image, Image.Image, str, str]:
    """2-frame loading spinner vs loaded target button."""
    w, h = 384, 216
    still_loading = rng.random() < 0.5
    btn_x = rng.randint(110, 230)
    btn_y = rng.randint(85, 145)
    btn_w, btn_h = 94, 28
    btn_lbl = rng.choice(["Play Now", "Continue", "Download", "Submit", "Open Video"])

    def spinner_frame(angle_offset: int) -> Image.Image:
        img = Image.new("RGB", (w, h), (18, 18, 22))
        d = ImageDraw.Draw(img)
        cx, cy = w // 2, h // 2
        d.arc([cx - 18, cy - 18, cx + 18, cy + 18], start=angle_offset, end=angle_offset + 250, fill=(56, 189, 248), width=3)
        d.text((cx - 32, cy + 28), "LOADING...", fill=(180, 188, 200))
        return img

    f1 = spinner_frame(rng.randint(0, 120))
    if still_loading:
        f2 = spinner_frame(rng.randint(150, 320))
        return f1, f2, f"Click {btn_lbl} once the page loads", "«wait_speech!»"

    f2 = Image.new("RGB", (w, h), (18, 18, 22))
    d = ImageDraw.Draw(f2)
    d.rounded_rectangle([btn_x, btn_y, btn_x + btn_w, btn_y + btn_h], radius=6, fill=(37, 99, 235), outline=(147, 197, 253))
    d.text((btn_x + 14, btn_y + 8), btn_lbl, fill=(255, 255, 255))
    cx = clamp_1000((btn_x + btn_w / 2) / w * 1000)
    cy = clamp_1000((btn_y + btn_h / 2) / h * 1000)
    return f1, f2, f"Click {btn_lbl} once the page loads", f"«click!{cx},{cy}»"


def render_paint_verify_pair(rng: random.Random) -> tuple[Image.Image, Image.Image, str, str]:
    """2-frame MS Paint house coloring check: detect unfilled white face vs finished drawing."""
    w, h = 384, 216
    unfilled = rng.random() < 0.65
    img1 = Image.new("RGB", (w, h), (255, 255, 255))
    d1 = ImageDraw.Draw(img1)
    # Outline house in frame 1
    d1.rectangle([120, 96, 260, 180], outline=(0, 0, 0), width=2)
    d1.polygon([(120, 96), (190, 44), (260, 96)], outline=(0, 0, 0), width=2)

    img2 = img1.copy()
    d2 = ImageDraw.Draw(img2)
    # Frame 2: roof red, wall either unfilled white OR filled yellow
    d2.polygon([(122, 95), (190, 46), (258, 95)], fill=(220, 38, 38), outline=(0, 0, 0))
    if not unfilled:
        d2.rectangle([122, 98, 258, 178], fill=(250, 204, 21), outline=(0, 0, 0))
        return img1, img2, "Check if the house roof is red and wall is yellow", '«done!"Roof is red and wall is yellow"»'

    cx = clamp_1000(190 / w * 1000)
    cy = clamp_1000(138 / h * 1000)
    return img1, img2, "Fill the remaining white front wall of the house", f"«click!{cx},{cy}»"


def build_synthetic_stream_and_highlight_rows(
    rng: random.Random, img_dir: Path, n_stream: int = 4000, n_gh: int = 1000
) -> tuple[list[dict], list[dict]]:
    train_rows: list[dict] = []
    val_rows: list[dict] = []

    print(f"[build_vision] Synthesizing {n_stream} 2-frame DXGI stream + {n_gh} GitHub visual highlight rows...", flush=True)
    val_gh = min(80, max(1, n_gh // 10))
    for i in range(n_gh):
        img, speech, cx, cy, bbox = render_github_star_scene(rng)
        rel = f"imgs/gh_star_{i:05d}.jpg"
        save_resized_jpeg(img, img_dir / rel, max_edge=384)
        row = make_ril_row(
            "vision_ril",
            "synth_gh_highlight",
            VISION_RIL_SYSTEM,
            f'<image>\nSPEECH[final]: "{speech}"',
            f"«annotate!{cx},{cy}»",
            images=[rel],
            bbox_norm=bbox,
        )
        (val_rows if i < val_gh else train_rows).append(row)

    val_str = min(200, max(1, n_stream // 10))
    for i in range(n_stream):
        k = i % 4
        if k in (0, 1):
            f1, f2, goal, act = render_tetris_pair(rng)
            cat = "stream_tetris"
        elif k == 2:
            f1, f2, goal, act = render_loading_vs_ready_pair(rng)
            cat = "stream_loading"
        else:
            f1, f2, goal, act = render_paint_verify_pair(rng)
            cat = "stream_paint"
        r1 = f"imgs/str_{i:05d}_a.jpg"
        r2 = f"imgs/str_{i:05d}_b.jpg"
        save_resized_jpeg(f1, img_dir / r1, max_edge=384)
        save_resized_jpeg(f2, img_dir / r2, max_edge=384)
        row = make_ril_row(
            "stream_ril",
            cat,
            STREAM_RIL_SYSTEM,
            f'<image>\n<image>\nSPEECH[final]: "{goal}"',
            act,
            images=[r1, r2],
        )
        (val_rows if i < val_str else train_rows).append(row)

    return train_rows, val_rows


# ---------------------------------------------------------------------------
# Mode D: OneJev System-1 Replay (`qev-labels-v2` Voice + Visual Judge)
# ---------------------------------------------------------------------------

def stamp_blocker_overlay(base_img: Image.Image, blocker_kind: str) -> Image.Image:
    img = base_img.copy()
    w, h = img.size
    d = ImageDraw.Draw(img)
    box = [w // 6, h // 5, w * 5 // 6, h * 4 // 5]
    if blocker_kind == "popup_modal":
        d.rounded_rectangle(box, radius=8, fill=(24, 24, 28), outline=(140, 140, 155), width=2)
        d.text((box[0] + 14, box[1] + 16), "We value your privacy", fill=(244, 244, 245))
        d.rounded_rectangle([box[0] + 14, box[3] - 32, box[0] + 110, box[3] - 10], radius=4, fill=(37, 99, 235))
        d.text((box[0] + 22, box[3] - 26), "Accept all", fill=(255, 255, 255))
    elif blocker_kind == "captcha":
        d.rounded_rectangle(box, radius=8, fill=(250, 250, 252), outline=(180, 184, 190), width=2)
        d.text((box[0] + 14, box[1] + 18), "Verify you are human", fill=(20, 20, 25))
        d.rectangle([box[0] + 18, box[1] + 48, box[0] + 36, box[1] + 66], outline=(80, 80, 90), width=2)
        d.text((box[0] + 44, box[1] + 50), "I'm not a robot", fill=(30, 30, 35))
    elif blocker_kind == "login_wall":
        d.rounded_rectangle(box, radius=8, fill=(18, 22, 30), outline=(96, 165, 250), width=2)
        d.text((box[0] + 16, box[1] + 16), "Sign in to continue", fill=(244, 244, 245))
        d.rectangle([box[0] + 16, box[1] + 44, box[2] - 16, box[1] + 66], fill=(32, 38, 48), outline=(90, 96, 110))
        d.text((box[0] + 22, box[1] + 50), "Email or password", fill=(160, 170, 185))
    elif blocker_kind == "error_dialog":
        d.rounded_rectangle(box, radius=8, fill=(35, 16, 18), outline=(248, 113, 113), width=2)
        d.text((box[0] + 14, box[1] + 16), "Error: Something went wrong", fill=(254, 202, 202))
        d.text((box[0] + 14, box[1] + 42), "This site can't be reached", fill=(248, 180, 180))
    return img


def build_onejev_replay_rows(
    rng: random.Random,
    img_dir: Path,
    bg_pool: list[tuple[str, str]],
    n_voice: int = 3800,
    n_visual: int = 3200,
) -> tuple[list[dict], list[dict]]:
    """Builds exact `onejev.rs` System-1 rows so Dive-Vision-0.8B preserves & sharpens OneJev!"""
    train_rows: list[dict] = []
    val_rows: list[dict] = []

    print(f"[build_vision] Building {n_voice} OneJev voice + {n_visual} OneJev visual judge rows...", flush=True)

    direct_cmds = [
        "Open YouTube and search MrBeast",
        "Scroll down a bit",
        "Highlight how many stars it has",
        "Copy the link and paste it in Docs",
        "Stop everything",
        "Click the second video",
        "Switch back to GitHub",
        "Open Paint and draw a house",
        "Make the roof red instead",
        "Play the Tetris game",
        "Pause the video",
        "Can you check my recent repo?",
        "Go to my profile",
        "Press enter",
        "Type hello world",
    ]
    side_talk = [
        "Yeah I'll call you back in five minutes mom",
        "Hold on let me grab some water",
        "Haha did you see that match yesterday?",
        "Wait where did I put my phone",
        "Dude this coffee is so cold",
        "Okay see you tonight at seven",
        "Hmm I think it's raining outside",
        "One second someone's at the door",
        "Yeah bro I already ate lunch",
        "Nice weather today honestly",
    ]
    windows = ["Main: YouTube - Dia", "Untitled document - Google Docs", "GitHub - AliSharjeell/Parachute", "Untitled - Paint", "Visual Studio Code"]

    # 1. Text Voice Aside Gating & Continuation Routing
    val_v = min(200, max(1, n_voice // 10))
    for i in range(n_voice):
        is_direct = (i % 2) == 0
        utter = rng.choice(direct_cmds if is_direct else side_talk)
        win = rng.choice(windows)
        if i % 3 != 0:
            row = make_onejev_row(
                "onejev_voice_gate",
                {"active_window": win, "transcript": utter},
                "Is the speaker addressing the desktop assistant to perform a computer action?",
                [
                    ("A", "Yes — direct request, follow-up, or correction for the assistant."),
                    ("B", "No — side conversation, ambient speech, or talking to someone else."),
                ],
                "A" if is_direct else "B",
            )
        else:
            # 3-way route classification matching Parachute's fast voice nav!
            nav_cases = [
                ("Open YouTube", "A"),
                ("Go to GitHub", "A"),
                ("Switch back to Google Docs", "B"),
                ("Go back to my YouTube tab", "B"),
                ("Open Calculator", "C"),
                ("Launch MS Paint", "C"),
                ("Highlight how many stars it has", "D"),
                ("Scroll down and find the PDF", "D"),
            ]
            u, gold = rng.choice(nav_cases)
            row = make_onejev_row(
                "onejev_nav_route",
                {"active_window": win, "transcript": u},
                "Which fast navigation route best matches this command?",
                [
                    ("A", "open_url: open a website directly by URL."),
                    ("B", "switch_tab: switch to an already-open browser tab or window."),
                    ("C", "open_app: launch a local desktop application."),
                    ("D", "none: requires full UIA/vision planning instead of a direct launch."),
                ],
                gold,
            )
        (val_rows if i < val_v else train_rows).append(row)

    # 2. Visual Post-Action Verification (EXACT `onejev.rs::verify_visual_outcome` prompts!)
    blocker_opts = [
        ("A", "none: No unexpected obstacle; normal target UI is visible."),
        ("B", "popup_modal: A cookie banner, modal popup, permission dialog, or overlay blocks the target."),
        ("C", "captcha: A CAPTCHA, bot check, or human verification challenge is visible."),
        ("D", "login_wall: A sign-in, password, or 2FA wall blocks access."),
        ("E", "error_dialog: An error alert, crash dialog, or failure message is shown."),
    ]
    noul_opts = [("A", "Yes"), ("B", "No")]

    val_vis = min(200, max(1, n_visual // 10))
    for i in range(n_visual):
        if bg_pool:
            base_rel, base_desc = rng.choice(bg_pool)
            base_path = img_dir / base_rel
            base_img = Image.open(base_path).convert("RGB")
        else:
            base_img = Image.new("RGB", (384, 216), (24, 26, 32))
            base_rel = ""
            base_desc = "desktop screen"

        sub = i % 3
        if sub == 0:
            # Blocker classification (5-way exact match to onejev.rs!)
            blk_idx = i % 5
            blk_names = ["none", "popup_modal", "captcha", "login_wall", "error_dialog"]
            blk_kind = blk_names[blk_idx]
            gold = ["A", "B", "C", "D", "E"][blk_idx]
            if blk_kind == "none" and base_rel:
                rel = base_rel
            else:
                rel = f"imgs/oj_blk_{i:05d}.jpg"
                save_resized_jpeg(stamp_blocker_overlay(base_img, blk_kind), img_dir / rel, max_edge=384)
            row = make_onejev_row(
                "onejev_visual_blocker",
                {"goal": base_desc, "last_action": "Clicked element", "screen": "<image>"},
                "Is an unexpected obstacle blocking progress on this screen?",
                blocker_opts,
                gold,
                images=[rel],
            )
        elif sub == 1:
            # Loading check (spinner vs normal settled UI)
            is_loading = (i % 2) == 0
            if is_loading:
                f1, _, _, _ = render_loading_vs_ready_pair(rng)
                rel = f"imgs/oj_load_{i:05d}.jpg"
                save_resized_jpeg(f1, img_dir / rel, max_edge=384)
            else:
                rel = base_rel or f"imgs/oj_ready_{i:05d}.jpg"
                if not base_rel:
                    save_resized_jpeg(base_img, img_dir / rel, max_edge=384)
            row = make_onejev_row(
                "onejev_visual_loading",
                {"goal": "Open the target page", "last_action": "Opened URL", "screen": "<image>"},
                "Is the target page or app still visibly loading, buffering, or transitioning?",
                noul_opts,
                "A" if is_loading else "B",
                images=[rel],
            )
        else:
            # Visual done check (Paint filled vs unfilled, or normal loaded vs error/login blocker)
            is_done = (i % 2) == 0
            if (i % 4) < 2:
                _, f2, _, act = render_paint_verify_pair(rng)
                done_now = act.startswith("«done!")
                rel = f"imgs/oj_paint_{i:05d}.jpg"
                save_resized_jpeg(f2, img_dir / rel, max_edge=384)
                goal = "Color the house roof red and front wall yellow"
                gold = "A" if done_now else "B"
            else:
                if is_done and base_rel:
                    rel = base_rel
                    goal = f"Navigate to: {base_desc}"
                    gold = "A"
                else:
                    rel = f"imgs/oj_fail_{i:05d}.jpg"
                    save_resized_jpeg(stamp_blocker_overlay(base_img, rng.choice(["error_dialog", "login_wall"])), img_dir / rel, max_edge=384)
                    goal = f"Open and view: {base_desc}"
                    gold = "B"
            row = make_onejev_row(
                "onejev_visual_done",
                {"goal": goal, "last_action": "Executed step", "screen": "<image>"},
                "Has the user's goal already visibly succeeded on this screen?",
                noul_opts,
                gold,
                images=[rel],
            )
        (val_rows if i < val_vis else train_rows).append(row)

    return train_rows, val_rows


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out-dir", type=Path, default=Path("/content/dive_vision_data"))
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--n-dom-synth", type=int, default=10000)
    ap.add_argument("--n-mind2web", type=int, default=5500)
    ap.add_argument("--n-waveui", type=int, default=10000)
    ap.add_argument("--n-showui-desktop", type=int, default=4500)
    ap.add_argument("--n-showui-web", type=int, default=3500)
    ap.add_argument("--n-stream", type=int, default=4000)
    ap.add_argument("--n-gh-highlight", type=int, default=1000)
    ap.add_argument("--n-onejev-voice", type=int, default=3800)
    ap.add_argument("--n-onejev-visual", type=int, default=3200)
    args = ap.parse_args()

    rng = random.Random(args.seed)
    args.out_dir.mkdir(parents=True, exist_ok=True)

    dom_tr, dom_va = build_dom_ril_rows(rng, args.n_dom_synth, args.n_mind2web)
    vis_tr, vis_va, bg_pool = load_real_gui_grounding(
        rng, args.out_dir, args.n_waveui, args.n_showui_desktop, args.n_showui_web
    )
    str_tr, str_va = build_synthetic_stream_and_highlight_rows(
        rng, args.out_dir, args.n_stream, args.n_gh_highlight
    )
    oj_tr, oj_va = build_onejev_replay_rows(
        rng, args.out_dir, bg_pool, args.n_onejev_voice, args.n_onejev_visual
    )

    train_all = dom_tr + vis_tr + str_tr + oj_tr
    val_all = dom_va + vis_va + str_va + oj_va
    rng.shuffle(train_all)
    rng.shuffle(val_all)

    def write_jsonl(path: Path, items: list[dict]) -> None:
        with path.open("w", encoding="utf-8") as f:
            for it in items:
                f.write(json.dumps(it, ensure_ascii=False) + "\n")

    write_jsonl(args.out_dir / "train.jsonl", train_all)
    write_jsonl(args.out_dir / "val.jsonl", val_all)

    # Text calibration corpus for domain-aware `llama-imatrix` quantization
    calib_lines = []
    for it in (dom_tr[:400] + oj_tr[:200]):
        if it["mode"] == "onejev":
            calib_lines.append(
                f"<|im_start|>system\n{it['system']}<|im_end|>\n"
                f"<|im_start|>user\n{it['user']}<|im_end|>\n"
                f"<|im_start|>assistant\n<think>\n\n</think>\n\n{it['target']}<|im_end|>"
            )
        else:
            calib_lines.append(
                f"<|im_start|>system\n{it['system']}<|im_end|>\n"
                f"<|im_start|>user\n{it['user']}<|im_end|>\n"
                f"<|im_start|>assistant\n<think>\n\n</think>\n{it['target']}<|im_end|>"
            )
    (args.out_dir / "imatrix_calib.txt").write_text("\n\n".join(calib_lines), encoding="utf-8")

    stats = {
        "train_total": len(train_all),
        "val_total": len(val_all),
        "dom_train": len(dom_tr),
        "vision_train": len(vis_tr),
        "stream_train": len(str_tr),
        "onejev_train": len(oj_tr),
        "bg_pool": len(bg_pool),
    }
    (args.out_dir / "dataset_stats.json").write_text(json.dumps(stats, indent=2))
    print("[build_vision] DONE:", json.dumps(stats, indent=2), flush=True)


if __name__ == "__main__":
    main()
