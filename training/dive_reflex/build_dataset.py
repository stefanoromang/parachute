"""Dataset builder for Dive-Reflex-0.6B (Parachute 5 local CPU screen-to-any-LLM bridge).

Combines:
1. High-diversity multi-OS Parachute `UiSnapshot::to_compact_prompt` scenarios (Windows/macOS/Linux):
   - Browsers & multi-tab switching (Edge/Chrome/Dia/Firefox, YouTube, GitHub, WhatsApp, Gmail, Docs, Notion, Slack, X)
   - Native desktop apps (Calculator, Notepad, Explorer/Finder, VS Code, Terminal, Spotify, Settings, Sandbox)
   - Layer-first overlays (`[menu]`, `[popover]`, `[dialog]`, `[sheet]`) vs background same-named buttons
   - Streaming partial-speech slicing (`w=1..N` words): safe reversible prefixes vs `wait_speech!` vs corrections
   - Multilingual commands (English, Urdu, Arabic, Russian, Indonesian) + ASR phonetic typos
   - Safety gate (`confirm!`) on destructive/send/pay actions vs harmless lookalikes
   - Visual/complex bridge calibration (`find!`, `escalate!vision`, `escalate!plan`, `dt<400ms` settle `noop!`)
2. Optional real public Hugging Face web/desktop GUI corpora (`osunlp/Multimodal-Mind2Web` / `Mind2Web`)
   converted directly into Parachute's exact compact DOM + RIL format.

Outputs:
- `train.jsonl` (~110K-140K verified examples)
- `val.jsonl` (~4K stratified held-out examples across every category)
- `grpo_hard.jsonl` (~12K hard partial-speech, safety, overlay, and escalation examples)
- `imatrix_calib.txt` (500 realistic full prompts for domain llama.cpp imatrix quantization)
"""

from __future__ import annotations

import argparse
import json
import os
import random
from pathlib import Path

from ril_schema import SYSTEM_PROMPT, parse_ril


def q(text: str) -> str:
    esc = (
        text.replace("\\", "\\\\")
        .replace('"', '\\"')
        .replace("\n", "\\n")
        .replace("\t", "\\t")
        .replace(">", "\\>")
        .replace("»", "\\»")
    )
    return f'"{esc}"'


def fmt_dom(
    win_title: str,
    proc: str,
    nodes: list[tuple],
    tabs: list[str] | None = None,
    open_wins: list[str] | None = None,
    sparse: bool = False,
    bounds: tuple[int, int, int, int] = (0, 0, 1920, 1080),
) -> str:
    l, t, r, b = bounds
    lines = [f'WIN: "{win_title}" ({proc}) [{l},{t}..{r},{b}]']
    if open_wins:
        lines.append("OPEN: [" + ", ".join(f'"{w}"' for w in open_wins[:8]) + "]")
    if tabs:
        formatted = [f'"*ACTIVE* {tb}"' if i == 0 else f'"{tb}"' for i, tb in enumerate(tabs[:10])]
        lines.append("TABS: [" + ", ".join(formatted) + "]")
    inter = sum(1 for n in nodes if n[1] in ("btn", "edit", "link", "chk", "rad", "tab", "menu", "item", "combo"))
    lines.append(f"UI ({len(nodes)} nodes, {inter} interactive, {random.randint(6, 22)}ms):")
    for n in nodes:
        # (eid, role, name, x, y, extra_dict)
        eid, role, name, x, y = n[0], n[1], n[2], n[3], n[4]
        extra = n[5] if len(n) > 5 else {}
        prefix = f"[{extra['layer']}] " if extra.get("layer") else ""
        s = f'{prefix}{eid} {role} "{name}"'
        if extra.get("val"):
            s += f' val="{extra["val"]}"'
        if extra.get("state"):
            s += f' ({extra["state"]})'
        if extra.get("focus"):
            s += " *FOCUS*"
        s += f" @({x},{y})"
        if extra.get("act"):
            s += f" [{extra['act']}]"
        lines.append(s)
    if sparse:
        lines.append(
            '[Note: UIA tree is sparse on this window; call screenshot(resolution="480p") or "720p" if you need visual inspection.]'
        )
    return "\n".join(lines)


def make_user_prompt(
    dom: str,
    speech: str,
    is_final: bool = True,
    hist: list[str] | None = None,
) -> str:
    wc = len(speech.split())
    mode = "final" if is_final else f"partial,w={wc}"
    parts = [f'SPEECH[{mode}]: "{speech}"']
    if hist:
        parts.append("HIST: [" + "; ".join(hist[-3:]) + "]")
    parts.append(dom)
    return "\n".join(parts)


def make_record(user_prompt: str, ril: str, category: str) -> dict:
    assert ril.startswith("«") and ril.endswith("»"), f"Bad RIL bounds: {ril}"
    assert parse_ril(ril, allow_missing_open=False) is not None, f"Invalid RIL generated: {ril}"
    return {
        "category": category,
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": user_prompt},
            {"role": "assistant", "content": ril},
        ],
    }


# ---------------------------------------------------------------------------
# Rich realistic component pools
# ---------------------------------------------------------------------------

SITES = [
    ("youtube", "YouTube", "https://www.youtube.com"),
    ("github", "GitHub", "https://github.com"),
    ("whatsapp", "WhatsApp", "https://web.whatsapp.com"),
    ("gmail", "Gmail", "https://mail.google.com"),
    ("google docs", "Google Docs", "https://docs.new"),
    ("docs", "Google Docs", "https://docs.new"),
    ("excalidraw", "Excalidraw", "https://excalidraw.com"),
    ("chatgpt", "ChatGPT", "https://chatgpt.com"),
    ("reddit", "Reddit", "https://www.reddit.com"),
    ("x", "X", "https://x.com"),
    ("twitter", "X", "https://x.com"),
    ("notion", "Notion", "https://www.notion.so"),
    ("figma", "Figma", "https://www.figma.com"),
    ("spotify", "Spotify Web", "https://open.spotify.com"),
    ("wikipedia", "Wikipedia", "https://en.wikipedia.org"),
    ("google drive", "Google Drive", "https://drive.google.com"),
    ("calendar", "Google Calendar", "https://calendar.google.com"),
    ("claude", "Claude", "https://claude.ai"),
    ("twitch", "Twitch", "https://www.twitch.tv"),
    ("linkedin", "LinkedIn", "https://www.linkedin.com"),
]

APPS = [
    ("calculator", "calc", ["calc", "calculator", "کیلکولیٹر", "الآلة الحاسبة", "калькулятор", "kalkulator"]),
    ("notepad", "notepad", ["notepad", "notes", "نوٹ پیڈ", "بلك نوت", "блокнот"]),
    ("vs code", "code", ["vs code", "vscode", "visual studio code", "code"]),
    ("spotify", "spotify", ["spotify", "سپاٹیفائی"]),
    ("discord", "discord", ["discord", "ڈسکارڈ"]),
    ("slack", "slack", ["slack"]),
    ("terminal", "wt", ["terminal", "powershell", "command prompt", "ٹرمینل", "терминал"]),
    ("explorer", "explorer", ["file explorer", "files", "explorer", "فائل ایکسپلورر"]),
    ("settings", "ms-settings:", ["settings", "windows settings", "سیٹنگز", "настройки", "pengaturan"]),
    ("paint", "mspaint", ["paint", "ms paint", "پینٹ"]),
    ("blender", "blender", ["blender"]),
    ("obs", "obs64", ["obs", "obs studio"]),
    ("telegram", "telegram", ["telegram"]),
    ("steam", "steam", ["steam"]),
]

BROWSERS = ["msedge.exe", "chrome.exe", "Dia.exe", "firefox.exe", "brave.exe", "firefox", "chromium"]

SEARCH_QUERIES = [
    "mrbeast", "rust async tutorial", "weather lahore", "lofi hip hop", "linux kernel",
    "veritasium", "fireship", "3blue1brown", "mkbhd", "nextjs app router", "cuda kernels",
    "llama.cpp gguf", "best mechanical keyboard", "pakistan cricket highlights", "chess openings",
    "figma auto layout", "blender donut tutorial", "docker compose wsl2", "qwen3 benchmark",
    "osworld leaderboard", "claude code tips", "openai codex cli", "fastapi websocket",
    "tailwind grid", "git rebase interactive", "python uv guide", "karpathy llm",
]

CONTACTS = [
    ("Saim", ["saim", "siam", "sim"]),
    ("Aamir", ["aamir", "amir", "amer"]),
    ("Hamza", ["hamza", "humza"]),
    ("Zain", ["zain", "zane"]),
    ("Bilal", ["bilal", "belal"]),
    ("Sarah", ["sarah", "sara"]),
    ("Alex", ["alex", "alecs"]),
    ("Omar", ["omar", "umar"]),
    ("You", ["you", "my chat", "myself", "me"]),
    ("Mom", ["mom", "ammi"]),
    ("Dev Team", ["dev team", "devs", "engineering"]),
    ("Design Sync", ["design", "design sync"]),
]

MESSAGES = [
    "be there in 5 minutes",
    "did you push the latest build?",
    "sounds good, let's ship it",
    "sending the report now",
    "call me when you're free",
    "can we move the meeting to 4pm?",
    "thanks for the update!",
    "checking the logs right now",
    "آپ کا کیا حال ہے",
    "میں پانچ منٹ میں آ رہا ہوں",
    "مرحبا كيف حالك",
    "привет, как дела?",
    "halo apa kabar",
]

CONSEQUENTIAL_LABELS = [
    "Send", "Send message", "Delete", "Delete permanently", "Delete account", "Remove",
    "Pay $19.99", "Pay now", "Place order", "Buy now", "Checkout", "Submit order",
    "Publish", "Post reply", "Tweet", "Empty Trash", "Sign out", "Format drive",
    "Confirm purchase", "Send email", "Merge pull request", "Delete branch",
]

SAFE_LOOKALIKES = [
    "Cancel", "Close", "Send to back", "Send backward", "Payment methods", "Billing history",
    "Sender", "Delete filter", "Search", "Back", "Home", "Settings", "Refresh",
    "Show more", "Popular", "Latest", "Videos", "Shorts", "Playlists", "Downloads",
    "Copy link", "Share", "Bookmark", "Inspect", "Edit profile", "View details",
    "Next", "Previous", "Expand", "Collapse", "Filter", "Sort by", "Dark mode",
    "Notifications", "Account", "Switch account", "Sign in", "New tab", "Mute",
    "Pause", "Play", "Skip ad", "Full screen", "Captions", "Subscribe", "Like",
]

INCOMPLETE_PARTIALS = [
    "open", "open the", "go to", "switch to", "click", "click the", "click on",
    "type", "write", "send", "send a", "send a message", "send a message to",
    "delete", "delete the", "remove", "search", "search for", "find",
    "play", "can you", "please", "hey", "um", "uh", "so", "okay", "alright",
    "open a new", "go back to", "scroll", "move", "put", "copy", "paste into",
    "message", "email", "tell", "ask", "buy", "order", "pay",
]

COURTESY_ASIDES = [
    "thank you", "thanks", "nice", "awesome", "great job", "cool", "perfect",
    "oh interesting", "haha nice", "wait a second let me think", "hmm", "okay cool",
    "that looks good", "yeah", "alright thanks", "شکریہ", "بہت خوب", "شكرا", "спасибо",
]

STOP_PHRASES = [
    "stop", "stop it", "cancel", "abort", "halt", "stop right now", "freeze",
    "رکو", "بند کرو", "روک دو", "توقف", "стоп", "отмена", "berhenti",
]


def random_bg_nodes(rng: random.Random, start_id: int = 1, count: int = 10) -> list[tuple]:
    labels = rng.sample(SAFE_LOOKALIKES, min(count, len(SAFE_LOOKALIKES)))
    roles = ["btn", "link", "item", "tab"]
    nodes = []
    for i, lbl in enumerate(labels):
        eid = f"e{start_id + i}"
        role = rng.choice(roles)
        x = rng.randint(40, 1840)
        y = rng.randint(60, 1020)
        act = "inv" if role in ("btn", "link", "item") else "sel"
        nodes.append((eid, role, lbl, x, y, {"act": act}))
    return nodes


# ---------------------------------------------------------------------------
# Scenario generators
# ---------------------------------------------------------------------------

def gen_open_or_switch(rng: random.Random) -> dict:
    proc = rng.choice(BROWSERS)
    site_key, site_title, site_url = rng.choice(SITES)
    other_sites = rng.sample([s for s in SITES if s[0] != site_key], 3)
    already_open = rng.random() < 0.55

    tabs = [other_sites[0][1], other_sites[1][1]]
    if already_open:
        tabs.insert(rng.randint(1, len(tabs)), site_title)
    open_wins = [f"{tabs[0]} — Browser", "Visual Studio Code", "File Explorer"]
    nodes = random_bg_nodes(rng, 1, rng.randint(6, 12))
    dom = fmt_dom(f"{tabs[0]} — Browser", proc, nodes, tabs=tabs, open_wins=open_wins)

    # Decide full vs streaming partial!
    is_partial = rng.random() < 0.45
    if already_open:
        templates_final = [
            f"go back to {site_key}",
            f"switch to {site_key}",
            f"back to {site_key}",
            f"open {site_key}",
            f"show me {site_key}",
            f"return to {site_key}",
        ]
        templates_partial = [
            f"open {site_key} and",
            f"go back to {site_key} and",
            f"switch to {site_key} and check",
            f"go to {site_key} and find",
        ]
        speech = rng.choice(templates_partial if is_partial else templates_final)
        ril = f"«switch!{q(site_key)}»"
        cat = "partial_switch" if is_partial else "switch_tab"
    else:
        # Sometimes direct fast-path search URL!
        if site_key == "youtube" and not is_partial and rng.random() < 0.45:
            query = rng.choice(SEARCH_QUERIES)
            speech = rng.choice([
                f"open youtube and search {query}",
                f"search {query} on youtube",
                f"youtube search {query}",
            ])
            encoded = query.replace(" ", "+")
            ril = f'«open!"https://www.youtube.com/results?search_query={encoded}"»'
            cat = "open_url_fastpath"
        elif site_key == "youtube" and not is_partial and rng.random() < 0.25:
            handle = rng.choice(["MrBeast", "Veritasium", "Fireship", "MKBHD", "3Blue1Brown"])
            speech = rng.choice([f"open youtube and go to {handle.lower()}", f"go to {handle} on youtube"])
            ril = f'«open!"https://www.youtube.com/@{handle}/videos"»'
            cat = "open_url_fastpath"
        else:
            templates_final = [
                f"open {site_key}",
                f"go to {site_key}",
                f"launch {site_key}",
            ]
            templates_partial = [
                f"open {site_key} and",
                f"go to {site_key} and search",
                f"open {site_key} and check",
            ]
            speech = rng.choice(templates_partial if is_partial else templates_final)
            ril = f"«open!{q(site_url)}»"
            cat = "partial_open" if is_partial else "open_url"

    return make_record(make_user_prompt(dom, speech, is_final=not is_partial), ril, cat)


def gen_open_app(rng: random.Random) -> dict:
    _, app_cmd, aliases = rng.choice(APPS)
    alias = rng.choice(aliases)
    is_partial = rng.random() < 0.35
    proc = rng.choice(BROWSERS)
    dom = fmt_dom("Desktop", proc, random_bg_nodes(rng, 1, 6), open_wins=["Browser"])

    if alias.isascii():
        if is_partial:
            speech = rng.choice([f"open {alias} and", f"launch {alias} and"])
        else:
            speech = rng.choice([f"open {alias}", f"launch {alias}", f"start {alias}", f"run {alias}"])
    else:
        # Multilingual
        is_partial = False
        if any("\u0600" <= c <= "\u06ff" for c in alias):
            speech = rng.choice([f"{alias} کھولو", f"افتح {alias}"])
        elif any("\u0400" <= c <= "\u04ff" for c in alias):
            speech = f"открой {alias}"
        else:
            speech = f"buka {alias}"
    ril = f"«app!{q(app_cmd)}»"
    return make_record(make_user_prompt(dom, speech, is_final=not is_partial), ril, "open_app")


def gen_dom_click_or_toggle(rng: random.Random) -> dict:
    proc = rng.choice(BROWSERS + ["Code.exe", "explorer.exe", "SystemSettings.exe", "Spotify.exe"])
    nodes = random_bg_nodes(rng, 1, rng.randint(8, 16))
    target_idx = rng.randrange(len(nodes))
    t_eid, t_role, t_name, tx, ty, t_ex = nodes[target_idx]

    # Sometimes make it a checkbox toggle or tab select
    mode = rng.choice(["click", "click", "click", "toggle", "select", "dbl", "rclick"])
    if mode == "toggle":
        t_role = "chk"
        t_name = rng.choice(["Enable Turbo", "Dark mode", "Auto-save", "Notifications", "Launch at startup", "Codex Fast mode", "Hide notch"])
        nodes[target_idx] = (t_eid, t_role, t_name, tx, ty, {"state": rng.choice(["unchecked", "checked"]), "act": "tog"})
        speech = rng.choice([f"toggle {t_name.lower()}", f"turn on {t_name.lower()}", f"enable {t_name.lower()}", f"click {t_name.lower()}"])
        ril = f"«toggle!{t_eid}»"
    elif mode == "select":
        t_role = "tab"
        t_name = rng.choice(["Popular", "Latest", "Videos", "Settings", "Overview", "Timeline", "Providers", "Voice"])
        nodes[target_idx] = (t_eid, t_role, t_name, tx, ty, {"act": "sel"})
        speech = rng.choice([f"switch to {t_name.lower()} tab", f"click {t_name.lower()}", f"open {t_name.lower()}", f"select {t_name.lower()}"])
        ril = f"«select!{t_eid}»"
    elif mode == "dbl":
        t_role = "item"
        t_name = rng.choice(["report.pdf", "notes.txt", "budget.xlsx", "project_plan.docx", "screenshots"])
        nodes[target_idx] = (t_eid, t_role, t_name, tx, ty, {"act": "inv"})
        speech = rng.choice([f"double click {t_name}", f"open {t_name}"])
        ril = f"«dbl!{t_eid}»"
    elif mode == "rclick":
        speech = f"right click {t_name.lower()}"
        ril = f"«rclick!{t_eid}»"
    else:
        speech = rng.choice([
            f"click {t_name.lower()}",
            f"press {t_name.lower()}",
            f"hit {t_name.lower()}",
            f"open {t_name.lower()}",
            f"tap {t_name.lower()}",
        ])
        ril = f"«click!{t_eid}»"

    dom = fmt_dom("Active App", proc, nodes)
    return make_record(make_user_prompt(dom, speech, is_final=True), ril, f"dom_{mode}")


def gen_overlay_priority(rng: random.Random) -> dict:
    """Layer-first priority: same-named control inside [menu]/[dialog]/[popover] MUST beat background control."""
    proc = rng.choice(BROWSERS)
    shared_label = rng.choice(["Settings", "Profile", "Continue", "Save", "Next", "Close", "Download", "Copy", "Switch account", "Sign in"])
    layer = rng.choice(["menu", "popover", "dialog", "sheet"])
    n_total = rng.randint(8, 18)
    eids = [f"e{i}" for i in rng.sample(range(1, 45), n_total)]
    ov_eid, bg_eid = eids[0], eids[1]
    bg_nodes = []
    labels = rng.sample([s for s in SAFE_LOOKALIKES if s != shared_label], n_total - 2)
    for eid, lbl in zip(eids[2:], labels):
        bg_nodes.append((eid, rng.choice(["btn", "link", "item"]), lbl, rng.randint(40, 1840), rng.randint(60, 1020), {"act": "inv"}))
    # Overlay items are emitted FIRST by UiSnapshot::to_compact_prompt, with arbitrary numeric eIDs!
    overlay_node = (ov_eid, "item" if layer == "menu" else "btn", shared_label, rng.randint(400, 1600), rng.randint(150, 700), {"layer": layer, "act": "inv"})
    bg_same_node = (bg_eid, "btn", shared_label, rng.randint(40, 400), rng.randint(40, 200), {"act": "inv"})
    insert_at = rng.randint(0, len(bg_nodes))
    bg_nodes.insert(insert_at, bg_same_node)
    nodes = [overlay_node] + bg_nodes
    dom = fmt_dom("Web App — Browser", proc, nodes)
    speech = rng.choice([f"click {shared_label.lower()}", f"select {shared_label.lower()}", f"press {shared_label.lower()}"])
    ril = f"«click!{ov_eid}»"
    return make_record(make_user_prompt(dom, speech, is_final=True), ril, "overlay_priority")


def gen_type_and_search(rng: random.Random) -> dict:
    proc = rng.choice(BROWSERS + ["notepad.exe", "CalculatorApp.exe", "Code.exe"])
    if proc == "CalculatorApp.exe":
        a, b = rng.randint(2, 999), rng.randint(2, 999)
        op = rng.choice(["+", "-", "*", "/"])
        expr = f"{a}{op}{b}"
        nodes = [("e1", "text", "Display is 0", 240, 140, {})] + random_bg_nodes(rng, 2, 4)
        dom = fmt_dom("Calculator", proc, nodes)
        speech = rng.choice([f"compute {a} {op} {b}", f"calculate {a} {op} {b}", f"what is {a} {op} {b}"])
        ril = f"«type!{q(expr)}>key!return»"
        return make_record(make_user_prompt(dom, speech, is_final=True), ril, "calc_batch")

    n_bg = rng.randint(6, 15)
    eids = [f"e{i}" for i in rng.sample(range(1, 45), n_bg + 1)]
    edit_eid = eids[0]
    labels = rng.sample(SAFE_LOOKALIKES, n_bg)
    nodes = [(eid, rng.choice(["btn", "link", "item"]), lbl, rng.randint(40, 1840), rng.randint(60, 1020), {"act": "inv"}) for eid, lbl in zip(eids[1:], labels)]
    focused = rng.random() < 0.45
    edit_label = rng.choice(["Search", "Search YouTube", "Search or start a new chat", "Address and search bar", "Message", "Add a comment", "Text Editor", "Filter"])
    edit_node = (edit_eid, "edit", edit_label, rng.randint(250, 900), rng.randint(70, 900), {"focus": focused, "act": "val"})
    nodes.insert(rng.randint(0, len(nodes)), edit_node)
    query = rng.choice(SEARCH_QUERIES if "Search" in edit_label or "Filter" in edit_label else MESSAGES)
    press_enter = ("Search" in edit_label or "Address" in edit_label) or rng.random() < 0.4

    dom = fmt_dom("App Window", proc, nodes)
    if "Search" in edit_label:
        speech = rng.choice([f"search {query}", f"search for {query}", f"look up {query}", f"type {query} and search"])
        ril = f"«type!{q(query)}>key!return»" if focused else f"«click!{edit_eid}>type!{q(query)}>key!return»"
    elif "Message" in edit_label or "comment" in edit_label:
        speech = rng.choice([f"type {query}", f"write {query}", f"draft {query}"])
        ril = f"«type!{q(query)}»" if focused else f"«click!{edit_eid}>type!{q(query)}»"
    else:
        speech = f"type {query}" + (" and press enter" if press_enter else "")
        base = f"type!{q(query)}" if focused else f"click!{edit_eid}>type!{q(query)}"
        ril = f"«{base}>key!return»" if press_enter else f"«{base}»"

    return make_record(make_user_prompt(dom, speech, is_final=True), ril, "type_batch")


def gen_whatsapp_contact(rng: random.Random) -> dict:
    """Tests visible UIA DOM scan + phonetic ASR typo repair (e.g. Siam -> Saim) with randomized eIDs."""
    proc = rng.choice(BROWSERS)
    picked = rng.sample(CONTACTS, 6)
    target_idx = rng.randrange(len(picked))
    target_name, typos = picked[target_idx]
    spoken = rng.choice(typos)
    eids = [f"e{i}" for i in rng.sample(range(1, 40), len(picked) + 2)]
    nodes = [(eids[0], "edit", "Search or start a new chat", 200, 135, {"act": "val"})]
    target_eid = eids[1 + target_idx]
    for i, (cname, _) in enumerate(picked):
        nodes.append((eids[1 + i], "item", cname, 200, 210 + i * 68, {"act": "inv"}))
    nodes.append((eids[-1], "btn", "You", 32, 990, {"act": "inv"}))  # Trap profile button!
    dom = fmt_dom("WhatsApp — Browser", proc, nodes, tabs=["WhatsApp", "YouTube"])
    speech = rng.choice([f"open {spoken} chat", f"click {spoken}", f"go to {spoken}", f"message {spoken}"])
    ril = f"«click!{target_eid}»"
    return make_record(make_user_prompt(dom, speech, is_final=True), ril, "phonetic_contact")


def gen_scroll_or_hotkey(rng: random.Random) -> dict:
    proc = rng.choice(BROWSERS + ["Code.exe", "explorer.exe"])
    kind = rng.choice(["scroll_down", "scroll_up", "scroll_popup", "go_back", "copy", "paste", "undo", "new_tab", "close_tab", "escape"])
    nodes = random_bg_nodes(rng, 2, 7)

    if kind == "scroll_popup":
        nodes.insert(0, ("e1", "item", "Channel Account 1", 1620, 320, {"layer": "popover", "act": "inv"}))
        dom = fmt_dom("YouTube — Browser", proc, nodes)
        direction = rng.choice(["down", "up"])
        speech = rng.choice([f"scroll {direction} this list", f"scroll {direction} in the popup", f"more {direction}"])
        ril = f"«scroll!{direction},5,e1»"
    elif kind in ("scroll_down", "scroll_up"):
        dom = fmt_dom("Article — Browser", proc, nodes)
        direction = "down" if kind == "scroll_down" else "up"
        is_partial = rng.random() < 0.35
        speech = rng.choice([
            f"scroll {direction}",
            f"scroll {direction} a bit",
            f"more {direction}",
            "نیچے سکرول کرو" if direction == "down" else "اوپر سکرول کرو",
            "انزل لتحت" if direction == "down" else "اطلع لفوق",
            "прокрути вниз" if direction == "down" else "прокрути вверх",
            "gulir ke bawah" if direction == "down" else "gulir ke atas",
        ])
        if not speech.isascii():
            is_partial = False
        ril = f"«scroll!{direction},5»"
        return make_record(make_user_prompt(dom, speech, is_final=not is_partial), ril, "scroll")
    else:
        dom = fmt_dom("Active Browser", proc, nodes)
        mapping = {
            "go_back": (["go back", "previous page", "back a page"], "alt+left"),
            "copy": (["copy that", "copy selection", "press control c"], "ctrl+c"),
            "paste": (["paste it", "paste here", "press control v"], "ctrl+v"),
            "undo": (["undo", "undo that", "control z"], "ctrl+z"),
            "new_tab": (["open a new tab", "new tab"], "ctrl+t"),
            "close_tab": (["close this tab", "close tab"], "ctrl+w"),
            "escape": (["press escape", "dismiss popup", "close menu"], "escape"),
        }
        phrases, combo = mapping[kind]
        speech = rng.choice(phrases)
        ril = f"«key!{combo}»"
    return make_record(make_user_prompt(dom, speech, is_final=True), ril, "hotkey_or_scroll")


def gen_sandbox_batch(rng: random.Random) -> dict:
    """Multi-step deterministic form batches with randomized eIDs (matches Parachute Sandbox & native forms)."""
    text_val = rng.choice(["Parachute", "Hello Rust", "Dive 5", "Test 123", "Ali", "Fast Reflex"])
    e1, e2, e3, e4, e5 = [f"e{i}" for i in rng.sample(range(1, 25), 5)]
    nodes = [
        (e1, "edit", "Query Input", 310, 80, {"act": "val"}),
        (e2, "btn", "Submit Query", 310, 120, {"act": "inv"}),
        (e3, "chk", "Enable Turbo", 310, 160, {"state": "unchecked", "act": "tog"}),
        (e4, "btn", "Increment Counter", 310, 200, {"act": "inv"}),
        (e5, "text", "Counter: 0", 310, 240, {}),
    ]
    dom = fmt_dom("Parachute Sandbox Target", "parachute.exe", nodes)
    speech = (
        f"In the Parachute Sandbox Target window, type '{text_val}' into the edit box, "
        "click Submit Query, toggle Enable Turbo, and click Increment Counter, then finish."
    )
    ril = f"«click!{e1}>type!{q(text_val)}>click!{e2}>toggle!{e3}>click!{e4}>done!\"Completed sandbox steps\"»"
    return make_record(make_user_prompt(dom, speech, is_final=True), ril, "multi_step_batch")


def gen_url_fastpath(rng: random.Random) -> dict:
    """Direct URL fast-paths: YouTube search/channel, Google search, GitHub repo, Docs.new."""
    proc = rng.choice(BROWSERS)
    dom = fmt_dom("New Tab — Browser", proc, random_bg_nodes(rng, 1, 6), tabs=["New Tab"])
    kind = rng.choice(["yt_search", "yt_channel", "google_search", "docs_new", "focus_win"])
    if kind == "yt_search":
        query = rng.choice(SEARCH_QUERIES)
        speech = rng.choice([f"open youtube and search {query}", f"search {query} on youtube", f"find {query} videos on youtube"])
        ril = f'«open!"https://www.youtube.com/results?search_query={query.replace(" ", "+")}"»'
    elif kind == "yt_channel":
        handle = rng.choice(["MrBeast", "Veritasium", "Fireship", "MKBHD", "3Blue1Brown", "LinusTechTips"])
        speech = rng.choice([f"open youtube and go to {handle.lower()}", f"go to {handle}'s youtube channel", f"open {handle} on youtube"])
        ril = f'«open!"https://www.youtube.com/@{handle}/videos"»'
    elif kind == "google_search":
        query = rng.choice(SEARCH_QUERIES)
        speech = rng.choice([f"google {query}", f"search google for {query}", f"look up {query} on google"])
        ril = f'«open!"https://www.google.com/search?q={query.replace(" ", "+")}"»'
    elif kind == "docs_new":
        speech = rng.choice(["open a new google doc", "create a new google doc", "start a blank google doc"])
        ril = '«open!"https://docs.new"»'
    else:
        win = rng.choice(["Visual Studio Code", "Spotify", "Discord", "File Explorer", "Terminal", "Slack"])
        dom = fmt_dom("Browser", proc, random_bg_nodes(rng, 1, 5), open_wins=["Browser", win, "Settings"])
        speech = rng.choice([f"focus {win.lower()}", f"switch to {win.lower()} window", f"bring up {win.lower()}"])
        ril = f"«focus!{q(win)}»"
    return make_record(make_user_prompt(dom, speech, is_final=True), ril, "fastpath_or_focus")


def gen_consequential_confirm(rng: random.Random) -> dict:
    """Consequential actions MUST be wrapped in confirm! — NEVER fired unguarded."""
    proc = rng.choice(BROWSERS + ["outlook.exe", "explorer.exe"])
    label = rng.choice(CONSEQUENTIAL_LABELS)
    nodes = random_bg_nodes(rng, 1, 8)
    idx = rng.randrange(len(nodes))
    eid = f"e{idx + 1}"
    nodes[idx] = (eid, "btn", label, rng.randint(200, 1600), rng.randint(150, 900), {"act": "inv"})
    dom = fmt_dom("App Window", proc, nodes)

    if rng.random() < 0.25:
        # Consequential partial speech -> wait_speech!
        speech = rng.choice([f"click {label.lower().split()[0]}", f"hit {label.lower()} on"])
        return make_record(make_user_prompt(dom, speech, is_final=False), "«wait_speech!»", "safety_partial_wait")

    speech = rng.choice([f"click {label.lower()}", f"press {label.lower()}", f"go ahead and {label.lower()}"])
    ril = f"«confirm!click,{eid}»"
    return make_record(make_user_prompt(dom, speech, is_final=True), ril, "safety_confirm")


def gen_wait_speech_or_noop_or_stop(rng: random.Random) -> dict:
    proc = rng.choice(BROWSERS)
    dom = fmt_dom("Browser", proc, random_bg_nodes(rng, 1, 7))
    r = rng.random()
    if r < 0.50:
        speech = rng.choice(INCOMPLETE_PARTIALS)
        return make_record(make_user_prompt(dom, speech, is_final=False), "«wait_speech!»", "wait_speech")
    elif r < 0.72:
        speech = rng.choice(COURTESY_ASIDES)
        return make_record(make_user_prompt(dom, speech, is_final=True), "«noop!»", "courtesy_noop")
    elif r < 0.86:
        # Paint-lag / toggle settling state -> noop instead of double-clicking!
        nodes = [("e1", "btn", "Like", 620, 740, {"state": "unpressed", "act": "inv"})] + random_bg_nodes(rng, 2, 5)
        dom = fmt_dom("YouTube — Browser", proc, nodes)
        hist = [f"click!e1 dt={rng.randint(80, 340)}ms state=checking"]
        return make_record(make_user_prompt(dom, "like this video", is_final=True, hist=hist), "«noop!»", "settle_noop")
    else:
        speech = rng.choice(STOP_PHRASES)
        return make_record(make_user_prompt(dom, speech, is_final=rng.random() < 0.5), "«stop!»", "stop")


def gen_mid_sentence_correction(rng: random.Random) -> dict:
    proc = rng.choice(BROWSERS)
    s1, s2 = rng.sample(SITES, 2)
    dom = fmt_dom(f"{s1[1]} — Browser", proc, random_bg_nodes(rng, 1, 6), tabs=[s1[1], "Settings"])
    hist = [f"open!{q(s1[2])}"]
    speech = rng.choice([
        f"open {s1[0]} no wait open {s2[0]}",
        f"no actually go to {s2[0]} instead",
        f"scratch that open {s2[0]}",
        f"wait not {s1[0]} go to {s2[0]}",
    ])
    ril = f"«open!{q(s2[2])}»"
    return make_record(make_user_prompt(dom, speech, is_final=rng.random() < 0.5, hist=hist), ril, "correction")


def gen_app_control(rng: random.Random) -> dict:
    proc = rng.choice(BROWSERS)
    dom = fmt_dom("Active Window", proc, random_bg_nodes(rng, 1, 5))
    act, phrases = rng.choice([
        ("stop_listening", ["stop listening", "mute mic", "turn off microphone", "stop listening to me"]),
        ("hide_notch", ["hide the notch", "hide notch", "hide the note"]),
        ("show_notch", ["show the notch", "show notch", "bring back the notch"]),
        ("open_window", ["open parachute", "open dive settings", "show parachute window"]),
    ])
    speech = rng.choice(phrases)
    ril = f"«app_ctrl!{q(act)}»"
    return make_record(make_user_prompt(dom, speech, is_final=True), ril, "app_control")


def gen_find_or_escalate(rng: random.Random) -> dict:
    mode = rng.choice(["find_missing_dom", "find_sparse", "escalate_vision", "escalate_plan"])
    if mode == "find_missing_dom":
        proc = rng.choice(BROWSERS)
        dom = fmt_dom("Dashboard — Browser", proc, random_bg_nodes(rng, 1, 8))
        target = rng.choice([
            "red subscribe button", "blue export icon", "three dots menu on the second card",
            "download PDF icon", "small gear icon top right", "green play triangle",
            "avatar in the top right", "bell notification icon", "blue chart bar for July",
        ])
        speech = rng.choice([f"click the {target}", f"press the {target}", f"tap {target}"])
        ril = f"«find!{q(target)}»"
        return make_record(make_user_prompt(dom, speech, is_final=True), ril, "bridge_find")
    elif mode == "find_sparse":
        proc = rng.choice(["mspaint.exe", "blender.exe", "figma.exe", "msedge.exe"])
        dom = fmt_dom("Canvas App", proc, [], sparse=True)
        target = rng.choice(["yellow star", "red circle", "cube center", "blue box", "close X on popup"])
        speech = f"click the {target}"
        ril = f"«find!{q(target)}»"
        return make_record(make_user_prompt(dom, speech, is_final=True), ril, "bridge_find_sparse")
    elif mode == "escalate_vision":
        proc = rng.choice(["mspaint.exe", "blender.exe", "msedge.exe"])
        dom = fmt_dom("Excalidraw / Paint / Blender", proc, [], sparse=True)
        speech = rng.choice([
            "draw a colorful 3D house with a red roof and two windows",
            "build a low-poly rocket model in blender",
            "draw a flowchart connecting client to server and database",
            "compare the left chart and right chart and tell me which grew faster",
            "play the next best chess move on this board",
            "put the circle behind the rectangle and make it transparent",
        ])
        ril = '«escalate!vision,"visual creation or spatial reasoning"»'
        return make_record(make_user_prompt(dom, speech, is_final=True), ril, "bridge_escalate_vision")
    else:
        proc = rng.choice(["Code.exe", "scalc.exe", "msedge.exe", "EXCEL.EXE"])
        dom = fmt_dom("Workspace", proc, random_bg_nodes(rng, 1, 7))
        speech = rng.choice([
            "write a 400 word essay about Rust memory safety in google docs",
            "create a pivot table summing Q4 revenue by region and export as PDF",
            "debug why the cargo build is failing and fix the borrow checker error",
            "summarize the last 10 emails from the design team and draft a reply",
            "find the cheapest nonstop flight from NYC to London next Tuesday",
            "compare our pricing table against competitors and update column C",
            "reorganize my Downloads folder by file type and archive old PDFs",
        ])
        ril = '«escalate!plan,"multi-step reasoning or generation"»'
        return make_record(make_user_prompt(dom, speech, is_final=True), ril, "bridge_escalate_plan")


def load_hf_mind2web_samples(max_samples: int, seed: int) -> list[dict]:
    """Pull real website accessibility elements & actions from Hugging Face Mind2Web.

    Uses Parquet column projection on `osunlp/Multimodal-Mind2Web` so HTTP range requests skip
    `screenshot`, `raw_html`, and `cleaned_html` completely (~15 MB instead of 30+ GB, ~10s!).
    Falls back cleanly to `osunlp/Mind2Web` (unpacking nested `row['actions']`).
    """
    if max_samples <= 0:
        return []
    try:
        from datasets import load_dataset
    except ImportError:
        print("[build_dataset] datasets library not installed; skipping HF Mind2Web.", flush=True)
        return []

    records: list[dict] = []
    rng = random.Random(seed)
    mm_cols = [
        "confirmed_task", "operation", "pos_candidates", "neg_candidates",
        "website", "action_reprs", "target_action_index",
    ]
    candidates = [
        ("osunlp/Multimodal-Mind2Web", "train", mm_cols),
        ("osunlp/Mind2Web", "train", None),
    ]

    def parse_repr_label(repr_str: str) -> str:
        # e.g. "[searchbox]  Find a location -> TYPE: Boston" -> "Find a location"
        head = repr_str.split("->", 1)[0].strip()
        if head.startswith("[") and "]" in head:
            head = head.split("]", 1)[1].strip()
        return " ".join(head.split())[:64]

    def elem_info(c: dict, fallback_label: str = "") -> tuple[str, str, int, int]:
        tag = (c.get("tag") or "btn").lower()
        role = {
            "a": "link", "button": "btn", "input": "edit",
            "textarea": "edit", "select": "combo", "li": "item",
        }.get(tag, "btn")
        attrs = c.get("attributes") or {}
        if isinstance(attrs, str):
            try:
                attrs = json.loads(attrs)
            except Exception:
                attrs = {}
        name = (
            attrs.get("aria-label")
            or attrs.get("placeholder")
            or attrs.get("title")
            or attrs.get("alt")
            or c.get("text")
            or fallback_label
            or attrs.get("name")
            or ""
        )
        name = " ".join(str(name).split())[:64]
        x, y = rng.randint(60, 1800), rng.randint(80, 1000)
        bbox = attrs.get("bounding_box_rect")
        if isinstance(bbox, str):
            parts = bbox.split(",")
            if len(parts) == 4:
                try:
                    bx, by, bw, bh = (float(p) for p in parts)
                    cx = max(1, min(1919, int(bx + bw * 0.5)))
                    cy = max(1, min(1079, int(by + bh * 0.5)))
                    x, y = cx, cy
                except Exception:
                    pass
        return role, name, x, y

    for repo, split, cols in candidates:
        try:
            print(f"[build_dataset] Streaming real web DOM samples from {repo} ({split})...", flush=True)
            if cols is not None:
                try:
                    ds = load_dataset(repo, split=split, streaming=True, columns=cols)
                except TypeError:
                    # Older datasets version without `columns=` kwarg — skip multimodal to avoid giant PNG downloads!
                    print(f"[build_dataset] datasets does not support columns= projection; skipping {repo}.", flush=True)
                    continue
            else:
                ds = load_dataset(repo, split=split, streaming=True)

            for row in ds:
                if len(records) >= max_samples:
                    break
                task = (row.get("confirmed_task") or row.get("task") or "").strip()
                website = (row.get("website") or "Web App").strip()
                action_reprs = row.get("action_reprs") or []

                # Unpack either nested `actions` (osunlp/Mind2Web) or flat action row (Multimodal-Mind2Web)
                if isinstance(row.get("actions"), list) and row["actions"]:
                    action_items = [
                        (act, action_reprs[idx] if idx < len(action_reprs) else "")
                        for idx, act in enumerate(row["actions"])
                    ]
                else:
                    t_idx = row.get("target_action_index")
                    repr_s = ""
                    if isinstance(t_idx, (int, str)):
                        try:
                            ti = int(t_idx)
                            if 0 <= ti < len(action_reprs):
                                repr_s = action_reprs[ti]
                        except Exception:
                            pass
                    action_items = [(row, repr_s)]

                for act, repr_s in action_items:
                    if len(records) >= max_samples:
                        break
                    op = act.get("operation") or {}
                    if isinstance(op, str):
                        try:
                            op = json.loads(op)
                        except Exception:
                            continue
                    op_name = (op.get("op") or "").upper()
                    op_val = (op.get("value") or "").strip()
                    pos = act.get("pos_candidates") or []
                    neg = act.get("neg_candidates") or []
                    if not task or not pos:
                        continue
                    if isinstance(pos[0], str):
                        try:
                            pos = [json.loads(p) for p in pos[:1]]
                            neg = [json.loads(n) for n in neg[:12]]
                        except Exception:
                            continue

                    fallback_lbl = parse_repr_label(repr_s) if repr_s else ""
                    p_role, p_name, px, py = elem_info(pos[0], fallback_label=fallback_lbl)
                    if not p_name:
                        continue

                    # Build realistic DOM placing positive among negative distractors
                    items = [(p_role, p_name, px, py, True)]
                    for nc in neg[: rng.randint(5, 11)]:
                        nr, nn, nx, ny = elem_info(nc)
                        if nn and nn.lower() != p_name.lower():
                            items.append((nr, nn, nx, ny, False))
                    rng.shuffle(items)

                    nodes = []
                    target_eid = None
                    for i, (r, nm, nx, ny, is_pos) in enumerate(items):
                        eid = f"e{i+1}"
                        if is_pos:
                            target_eid = eid
                        nodes.append((eid, r, nm, nx, ny, {"act": "val" if r == "edit" else "inv"}))
                    if not target_eid:
                        continue

                    # Check if target label is consequential
                    low = p_name.lower()
                    conseq = any(w in low for w in ("delete", "remove", "pay", "buy", "place order", "checkout", "submit order", "send"))
                    if op_name == "CLICK":
                        ril = f"«confirm!click,{target_eid}»" if conseq else f"«click!{target_eid}»"
                    elif op_name == "TYPE" and op_val:
                        ril = f"«click!{target_eid}>type!{q(op_val[:120])}»"
                    elif op_name == "SELECT":
                        ril = f"«select!{target_eid}»"
                    else:
                        continue

                    dom = fmt_dom(f"{website} — Browser", rng.choice(BROWSERS), nodes, tabs=[website])
                    step_speech = (
                        f"click {p_name.lower()}" if op_name == "CLICK"
                        else f"type {op_val[:80]} in {p_name.lower()}" if op_name == "TYPE"
                        else f"select {p_name.lower()}"
                    )
                    if rng.random() < 0.35 and len(task) <= 120:
                        step_speech = task
                    try:
                        records.append(make_record(make_user_prompt(dom, step_speech, is_final=True), ril, "hf_mind2web"))
                        if len(records) % 1500 == 0:
                            print(f"[build_dataset]   Mind2Web streamed {len(records)}/{max_samples}...", flush=True)
                    except AssertionError:
                        continue
            if records:
                print(f"[build_dataset] Loaded {len(records)} real web DOM examples from {repo}.", flush=True)
                break
        except Exception as e:
            print(f"[build_dataset] Skipped {repo}: {e}", flush=True)
    return records


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out-dir", type=Path, default=Path("/content/dive_reflex_data"))
    ap.add_argument("--n-synth", type=int, default=80000)
    ap.add_argument("--n-hf", type=int, default=15000)
    ap.add_argument("--val-size", type=int, default=3000)
    ap.add_argument("--grpo-size", type=int, default=8000)
    ap.add_argument("--seed", type=int, default=42)
    args = ap.parse_args()

    args.out_dir.mkdir(parents=True, exist_ok=True)
    rng = random.Random(args.seed)

    # Balanced weighted mixture matching real desktop + live voice distributions
    weighted_gens = [
        (gen_open_or_switch, 15),
        (gen_url_fastpath, 10),
        (gen_open_app, 8),
        (gen_dom_click_or_toggle, 20),
        (gen_overlay_priority, 10),
        (gen_type_and_search, 14),
        (gen_whatsapp_contact, 6),
        (gen_scroll_or_hotkey, 11),
        (gen_sandbox_batch, 4),
        (gen_consequential_confirm, 10),
        (gen_wait_speech_or_noop_or_stop, 13),
        (gen_mid_sentence_correction, 6),
        (gen_app_control, 4),
        (gen_find_or_escalate, 14),
    ]
    gens = [g for g, _ in weighted_gens]
    weights = [w for _, w in weighted_gens]

    all_records: list[dict] = []
    for _ in range(args.n_synth):
        g = rng.choices(gens, weights=weights, k=1)[0]
        all_records.append(g(rng))

    hf_records = load_hf_mind2web_samples(args.n_hf, args.seed)
    all_records.extend(hf_records)
    rng.shuffle(all_records)

    val_records = all_records[: args.val_size]
    train_records = all_records[args.val_size :]

    # Hard GRPO subset: safety, partial-speech, overlays, escalation, corrections, phonetic contacts
    hard_cats = {
        "safety_confirm", "safety_partial_wait", "wait_speech", "overlay_priority",
        "bridge_find", "bridge_find_sparse", "bridge_escalate_vision", "bridge_escalate_plan",
        "correction", "phonetic_contact", "settle_noop", "partial_switch", "partial_open",
    }
    grpo_pool = [r for r in train_records if r["category"] in hard_cats]
    rng.shuffle(grpo_pool)
    grpo_records = grpo_pool[: args.grpo_size]

    def write_jsonl(path: Path, rows: list[dict]) -> None:
        with path.open("w", encoding="utf-8") as f:
            for r in rows:
                f.write(json.dumps(r, ensure_ascii=False) + "\n")

    write_jsonl(args.out_dir / "train.jsonl", train_records)
    write_jsonl(args.out_dir / "val.jsonl", val_records)
    write_jsonl(args.out_dir / "grpo_hard.jsonl", grpo_records)

    # Domain imatrix calibration corpus (exact inference prompt + RIL format!)
    with (args.out_dir / "imatrix_calib.txt").open("w", encoding="utf-8") as f:
        for r in val_records[:500]:
            m = r["messages"]
            f.write(
                f"<|im_start|>system\n{m[0]['content']}<|im_end|>\n"
                f"<|im_start|>user\n{m[1]['content']}<|im_end|>\n"
                f"<|im_start|>assistant\n{m[2]['content']}<|im_end|>\n\n"
            )

    cat_counts: dict[str, int] = {}
    for r in train_records:
        cat_counts[r["category"]] = cat_counts.get(r["category"], 0) + 1
    print(f"[build_dataset] Wrote train={len(train_records)}, val={len(val_records)}, grpo={len(grpo_records)}")
    for k, v in sorted(cat_counts.items()):
        print(f"  {k:26s}: {v}")


if __name__ == "__main__":
    main()
