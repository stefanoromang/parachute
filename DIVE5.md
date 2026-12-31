# Parachute 5 Roadmap

**Zero-Think Instant Execution · Sub-1B CPU Reflex Bridge · Skydive/FlashCUA-Class Streaming · Public Benchmarks**

> **Mission:** Transform Parachute from a turn-based prompt-and-wait agent into a **continuous, real-time collaborator** (Skydive / FlashCUA UX): eliminate unnecessary model thinking, push routine desktop actions to **`<= 400 ms`** on cloud System 1 and **`<= 200 ms` offline on CPU** via our custom sub-1B local model stack, preserve high accuracy via a **Local Reflex ↔ Cloud System 1/2** architecture, and prove results on **Realtime-Bench v1.5** (`realtimeagents.org/leaderboard/?version=1.5`) and **OSWorld / OSWorld-50 (`cua-speedrun`)**.
>
> **Companion Blueprint:** For the full **[Pranjal2041/FlashCUA](https://github.com/Pranjal2041/FlashCUA)** teardown, **sub-1B CPU local model architecture (`Dive-Reflex-0.6B` + `Dive-Ground-0.5B` + `Earlybird-29M`)**, dataset curation & GRPO training pipeline, and **Colab Pro (A100 + L4) + 2× Kaggle T4** compute budget, see **[docs/DIVE5_LOCAL_MODEL.md](docs/DIVE5_LOCAL_MODEL.md)**.

---

## 1. Where Parachute Stands Entering Dive 5

Parachute v3 and v4 (plus native Linux PRs #32, #38–#42, #46–#48, cross-platform **Codex Fast**, and **Off / No-Think** `ReasoningEffort::None`) shipped a strong multi-OS Rust foundation across Windows, macOS, and Linux:
- Native accessibility trees (Windows UIA, macOS AX, Linux AT-SPI2) + event watchers + live `verify_target` + Set-of-Mark `#1..#48` badges + un-bypassable `Confirm` dialog + `parachute mcp`.
- Mid-sentence intent generation fencing, `UtteranceEnd`, panel-bound scrolling, honest `Executed` vs `Verified` states, 48-tile dirty-region crops + image deduplication, and `AttemptSpan` telemetry.
- Native Linux support (originally Dive 5 Pillar 1) is **already shipped**.

### The 7 Remaining Bottlenecks Blocking Skydive-Level Speed
1. **Linux Speed Wins Still Gated Out of Windows & macOS:** `cli_isolation` (skipping personal Codex/Claude skills, MCP tool manifests, and hooks) and `StreamingActionParser::steps_first()` + zero-`"thought"` prompt formatting are still `#[cfg(target_os = "linux")]`. Windows/macOS still pay thousands of tokens of CLI coding-agent prefill and emit `"thought":"..."` before `"steps":[...]`.
2. **4,500-Token Monolithic `SYSTEM_PROMPT`:** Every new session sends 31 tools + huge app-specific recipes (Paint 3D houses, Blender `bpy`, Krillion, Chess, Google Docs, WhatsApp, Excalidraw), while the ~110-token `CONTROLS` prompt is locked to Antigravity text-only forms.
3. **No Hard Anti-Thinking Enforcement or Output Budget Caps:** Cloud HTTP BYOK still uses `/chat/completions` without `max_output_tokens`, JSON-schema strictness, Anthropic `«` / `{"steps":[` prefill, persistent **OpenAI WebSocket Responses API**, or a **Thinking-Stall Circuit Breaker** when a model ignores `effort: none`.
4. **Idle Waiting During Cloud `TurnDelta::Thought`:** When a reasoning model thinks for 1–3 seconds before emitting `TurnDelta::Text`, Parachute currently sits completely idle instead of **speculatively pre-verifying targets, pre-gliding the cursor, or safely pre-executing reversible navigation** concurrently with reasoning (Skydive's concurrent `Live video + Live audio + Reasoning + Actions` timeline).
5. **No Local Sub-1B CPU Screen-to-Any-LLM Bridge:** Routine voice/UIA actions that miss static Rust rules still pay a `2.1s–3.5s` cloud round-trip instead of executing offline on CPU in **`80–180 ms`**.
6. **Sequential Observation Wait Loops:** Dynamic/timed environments need an always-on background UIA + 48-tile visual delta ring and FlashCUA-style Ahead-of-Time (AoT) context compaction (`0 ms` capture wait at turn boundary).
7. **Public Benchmark Harnesses Not Yet Wired:** Neither **Realtime-Bench v1.5** nor **OSWorld / OSWorld-50 (`cua-speedrun`)** has an automated adapter yet (deferred until the Local Sub-1B Model + D5.0–D5.3 are validated).

---

## 2. Core Skydive UX Priorities for Parachute 5

Speed isn't just a benchmark metric — once action latency crosses the **Doherty Threshold (`<= 400 ms`)**, computer-use stops feeling like a prompt-and-wait tool and feels like a real-time collaborator sitting beside you:

1. **Time to First Action (P0):** Sub-200 ms on local CPU reflex (`Dive-Reflex-0.6B` + `Earlybird-29M`), sub-400 ms on cloud System 1, and concurrent speculative prefetch/pre-glide during System 2 thinking.
2. **Continuous Visual & Accessibility Context (P0):** Always-on background UIA/AT-SPI + 48-tile dirty-region ring with `dt=Xms` temporal awareness (understanding animations, OS paint lag, and moving objects without panic-retrying).
3. **Mid-Execution Interruptions & User Input Priority (P0):** Instant voice/text switching mid-session, live correction without restarting, and immediate human mouse/keyboard takeover.
4. **Fast Native Action Execution & Real-Time Safeguards (P1):** Adjustable cursor speed (`0 ms` instant mode for timed tasks), non-verbal visual overlays/annotations, and un-bypassable real-time interception before destructive actions.
5. **Low-Cost Multi-Provider Compatibility & Low Resource Footprint (P1):** Keep Parachute's main Rust binary `<= 25 MiB` (optional SHA-256 verified local model packs) while working with every subscription CLI and BYOK endpoint.

---

## 3. Unified Implementation Plan (Phases D5.0 – D5.5)

### Phase D5.0 — Cross-Platform Zero-Preamble & Zero-Bloat Foundation
**Target:** Cut warm turn prefill by `> 85%` (`~4,500` → `<= 500` tokens) and `first_complete_action_ms` by `>= 35%` across Windows, macOS, and Linux.

- **Un-gate `cli_isolation` on Windows & macOS** (`crates/parachute-core/src/config.rs`, `crates/parachute-providers/src/{engine,codex_app,claude_stream}.rs`, `crates/parachute-app/src/companion.rs`):
  - Skip personal Codex/Claude skills, MCP manifests, and hooks on all OSes (default ON for new profiles, toggleable in Settings).
- **Un-gate `steps_first` Zero-Preamble Streaming Cross-Platform** (`crates/parachute-agent/src/{prompt,harness}.rs`, `crates/parachute-providers/src/stream_parser.rs`):
  - Use `{"steps":[{"tool":...}]}` (no leading `"thought"` key) on Windows, macOS, and Linux for `Off` and `Low` effort.
  - Enable `StreamingActionParser::steps_first()` across all streaming providers; derive the Notch status caption directly from the streamed tool + target label.
- **Modular Core Kernel + Lazy App Addenda** (`crates/parachute-agent/src/prompt.rs`):
  - Replace the 4,500-token monolith with a byte-identical **~380-token Core Action Kernel** (preserves prompt cache hits) + lazy turn-level app addenda injected **only** when the active window/goal matches (`Paint`, `Excalidraw/Canvas`, `Blender`, `Docs/Office`, `Messaging`, `Games`).
  - Broaden the ~110-token `CONTROLS` prompt from Antigravity-only to **all providers** on clean native form windows.

### Phase D5.1 — Hard Anti-Thinking Locks, OpenAI WebSocket & Speculative Thought-Stream Execution
**Target:** `0` thinking tokens in **Off** mode; `<= 450 ms` p50 `first_complete_action_ms` on fast BYOK; zero idle dead-time when reasoning models think.

- **OpenAI Persistent WebSocket Responses API (`crates/parachute-providers/src/openai_ws.rs`):**
  - Persistent duplex `wss://api.openai.com/v1/responses` with `reasoning: { effort: "none" }`, `previous_response_id` delta chaining (sending ONLY new screen deltas), strict JSON schema, and `max_output_tokens` caps (`280` routine / `2048` creative).
- **Strict No-Think Locks & Fast BYOK Presets:**
  - Gemini BYOK: `thinkingBudget: 0` (Flash/Lite), `responseMimeType: "application/json"`, `maxOutputTokens`.
  - Anthropic BYOK: explicit `thinking: { type: "disabled" }` + assistant prefill (`{"steps":[` or `«`).
  - Codex: `effort: "none"` + `serviceTierForTurn: "priority"` (Fast) + `summary: "none"` + `cli_isolation`.
  - 1-click non-thinking BYOK presets: **Groq**, **Cerebras**, **Fireworks**, **OpenRouter (`:nitro`)**.
- **Thinking-Stall Circuit Breaker & `thinking_ms` Telemetry (`harness.rs`, `trace.rs`):**
  - Record exact `thinking_ms` and `thinking_chars` on every `AttemptSpan`.
  - If a provider ignores `Off` mode and streams `> 1,500 ms` of `TurnDelta::Thought` with `0` action tokens, log `ThinkingStall` and optionally preempt via System 1.
- **Concurrent Speculative Thought-Stream Execution (`crates/parachute-agent/src/thought_spec.rs`):**
  - Implements Skydive's concurrent `Reasoning + Actions` timeline safely in two strict tiers:
    - **Tier A — Zero-Risk Speculative Prefetch & Cursor Pre-Glide (Always ON):** Continuously scans `TurnDelta::Thought` for referenced UIA IDs (`e12`), tabs, apps, and URLs → immediately pre-verifies `e12` in UIA, pre-resolves `switch_tab`/`open_app` handles, pre-captures a dirty crop if the model remarks it needs to look closer, and **glides the visual agent cursor toward `(x, y)` without clicking** so click latency on confirmation is `0 ms`.
    - **Tier B — Guarded Reversible Pre-Dispatch (Opt-in):** For strictly reversible navigation ONLY (`open_url`, `switch_tab`, `open_app`, `focus`) — **never** `click`, `type_text`, `toggle`, `hotkey(enter/delete)`, or consequential controls — dispatches once a completed non-hedged commitment clause finishes (no `"maybe"` / `"or"` / `"wait"` / `"instead"`), and deduplicates the identical step in `ExecutionGate` when `TurnDelta::Text` completes.

### Phase D5.2 — Dual-Brain Architecture, FlashCUA RIL & Sub-1B CPU Local Bridge
**Target:** `80–180 ms` offline CPU actions on routine voice/UIA tasks; `>= 80%` of desktop turns handled at Tier 0 / 0.5 / 1 with System 2 accuracy on hard tasks.

```mermaid
flowchart TD
    In["Live Voice (Earlybird-29M 80ms) + Continuous UIA/Tile Delta"] --> T0{"Tier 0: Rust Local Rules\n(0–15 ms, 0 model)"}
    T0 -->|Matched| Gate["Single Desktop Execution Gate"]
    T0 -->|Miss| T05{"Tier 0.5: Local Dive-Reflex-0.6B\n(CPU GGUF + GBNF, 80–180 ms, $0)"}
    T05 -->|"«click/type/open/switch»"| Gate
    T05 -->|"«wait_speech!»"| In
    T05 -->|"«find!target»"| Ground["Local Dive-Ground-0.5B\n(384×384 Dirty Crop, 120ms CPU / 25ms Vulkan)"]
    Ground -->|"«click!x,y»"| Gate
    T05 -->|"«escalate!vision|plan»"| T1["Tier 1: Cloud System 1\n(Zero-Think Fast / WS, <=400ms)"]
    T1 -->|Stuck >= 2 or Complex| T2["Tier 2: Cloud System 2\n(Deep Planner + Thought-Stream Prefetch)"]
    T1 --> Gate
    T2 --> Gate
```

- **Tier 0.5 — Sub-1B CPU Local Model Stack (`docs/DIVE5_LOCAL_MODEL.md`):**
  - **`Dive-Reflex-0.6B`** (`Qwen/Qwen3-0.6B`, Q4_K_M ~390 MB, `llama.dll` loaded dynamically via `libloading`, pinned system KV cache, forced `«` prefill + GBNF grammar = **0.0% syntax error**, trained via SFT + verifiable GRPO on Colab Pro A100/L4 + free 2× Kaggle T4s).
  - **`Dive-Ground-0.5B`** (`LFM2-VL-450M` / `FastVLM-0.5B` shootout, Q4_K_M + `mmproj`, `384×384` dirty crops + Set-of-Mark) — gives even text-only or ultra-cheap cloud LLMs instant local visual clicking.
  - **`Earlybird-29M`** (17 MB 4-bit streaming ASR from FlashCUA) — optional 80 ms audio cadence + next-word speculation (`guess`) to slash speech-to-action latency.
- **FlashCUA Live RIL + Character-by-Character Typing:**
  - Upgrade [ril.rs](crates/parachute-providers/src/ril.rs) to stream live character chunks during `type!"..."` into [draft_stream.rs](crates/parachute-agent/src/draft_stream.rs) and promote RIL as the native wire format of `Dive-Reflex-0.6B` and verified System 1 models.
- **First-Class Dual-Brain Settings:**
  - Promote `stuck_escalation_model` into dedicated **System 1 (Fast Reflex)** and **System 2 (Deep Planner)** slots in Settings → Model; port Linux's fast game/board controller (`linux_gameplay.rs`) cross-platform.

### Phase D5.3 — Continuous Real-Time Perception & Zero-Wait Action Pipelining
**Target:** `<= 50 ms` p95 local inter-step overhead in Real-Time Mode; zero mid-turn compaction stalls.

- **Continuous Background Observation Ring (`crates/parachute-agent/src/observer.rs`):** Async UIA/AT-SPI diff + 48-tile screen delta capture running continuously while active so the next fresh observation is already ready in `0 ms` at turn end.
- **FlashCUA Ahead-of-Time (AoT) Context Compaction (`shrink_ahead`):** Downscale older frames to compact thumbnails asynchronously during execution/idle gaps (`~20 ms` slices) instead of mid-turn stalls.
- **Adaptive Zero-Wait Settle & `--realtime` Profile:** Exit `settle.rs` in `0 ms` on verified UIA/pixel delta; `--realtime` flag sets `cursor_glide_ms = 0`, `steps_first`, `effort: Off`, and tick-driven re-observation for timed interfaces.

### Phases D5.4 & D5.5 — Public Benchmarks *(Deferred until Local Sub-1B + D5.0–D5.3 are validated)*
- **D5.4 — Realtime-Bench v1.5 (`realtimeagents.org/leaderboard/?version=1.5`):**
  - Path A: Live browser run via `https://realtimeagents.org/test` (15 tasks: Work/Life/Play, official Wall-Clock leaderboard).
  - Path B: Automated WSL2 Ubuntu + Apptainer + `tide`/MCP 3-clock harness (Wall Clock vs Paused Clock vs Token Clock; target Wall/Paused ratio `>= 0.70`).
- **D5.5 — OSWorld-50 (`cua-speedrun`) & OSWorld-Verified:**
  - `benchmarks/osworld-speedrun/` (`init.py` off-the-clock Linux `parachute` warmup + `agent.py` on-the-clock run on Modal or local WSL2 Docker).
  - `benchmarks/osworld/parachute_osworld_agent.py` (`mm_agents` interface using native Linux AT-SPI2 + X11/XShm inside OSWorld Docker containers).

---

## 4. Execution Order

1. **Sub-1B CPU Local Model (`Dive-Reflex-0.6B`)** — Build dataset distillation + partial-speech slicing pipeline, train SFT + GRPO via Colab CLI (A100/L4) & Kaggle T4, quantize with domain `imatrix` to GGUF Q4_K_M/Q5_K_M, wire pure-Rust `llama-server` + GBNF runtime.
2. **Phases D5.0 → D5.3** — Ship cross-platform `cli_isolation`, `steps_first`, modular ~420-token Core Kernel, hard BYOK no-think locks + Speculative Thought-Stream Execution, FlashCUA RIL v2 live typing, Local Reflex CPU bridge, and continuous event-driven `ObservationRing`.
3. **Local Multimodal System-1 Judge (`OmniJev/OneJev-0.8B`)** — Pure-Rust `llama-server` logprob client + 1-click SHA-256-verified installer (`752 MB`) in Settings → Model for free offline voice aside/nav gating (`jev.rs`) and async local visual verification (`done` / `loading` / `blocker`), keeping it off the fast DOM critical path (see [docs/DIVE5_LOCAL_MODEL.md §8](docs/DIVE5_LOCAL_MODEL.md#8-3-tier-local-ai-roadmap-dive-reflex-06b--onejev-08b--dive-vision-08b)).
4. **Adaptive Live Video-Stream Model (`Dive-Vision-0.8B`, `Qwen/Qwen3.5-0.8B`)** — After validating v1 + OneJev numbers, train a single ~750 MB `Qwen3.5-0.8B` (18/24 linear-attention layers + `temporal_patch_size=2`) over UIA RIL + ScreenSpot/OS-Atlas/GroundUI + DXGI motion-diff frames for real-time games and DOM-blind canvases.
5. **Measure Live Speed & Accuracy** — Verify end-to-end voice-to-click latency and desktop accuracy on real tasks, then launch **D5.4 (Realtime-Bench v1.5)** & **D5.5 (OSWorld-50 / OSWorld)**.
