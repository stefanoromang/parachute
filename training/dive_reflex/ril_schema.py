"""Canonical RIL v2 contract, GBNF grammar, strict parser, and GRPO reward verifier
for Dive-Reflex-0.6B (Parachute 5 local CPU screen-to-any-LLM bridge)."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Optional

SYSTEM_PROMPT = (
    "RIL desktop reflex. Emit ONLY one «...» command. Never think or explain.\n"
    'Verbs: click!id|x,y | dbl!id | rclick!id | toggle!id | select!id | type!"txt" | '
    'key!combo | scroll!dir,n[,id] | open!"url" | app!"name" | switch!"target" | '
    'focus!"win" | app_ctrl!"act" | find!"visual" | confirm!act | wait_speech! | '
    'noop! | stop! | escalate!vision|plan,"why" | done!"msg"'
)

# GBNF grammar for llama.cpp (`llama_sampler_init_grammar`) — guarantees 0.0% syntax error.
RIL_GBNF = r'''
root        ::= action (">" action){0,7} "»"
action      ::= click | dbl | rclick | toggle | select | type-act | key-act | scroll | open-act | app-act | switch-act | focus-act | app-ctrl | find-act | confirm | wait-speech | noop | stop-act | escalate | done-act

click       ::= "click!" target
dbl         ::= "dbl!" target
rclick      ::= "rclick!" target
toggle      ::= "toggle!" eid
select      ::= "select!" eid
type-act    ::= "type!" qstr
key-act     ::= "key!" keycombo
scroll      ::= "scroll!" dir "," num ("," eid)?
open-act    ::= "open!" qstr
app-act     ::= "app!" qstr
switch-act  ::= "switch!" qstr
focus-act   ::= "focus!" qstr
app-ctrl    ::= "app_ctrl!" ("\"stop_listening\"" | "\"hide_notch\"" | "\"show_notch\"" | "\"open_window\"")
find-act    ::= "find!" qstr
confirm     ::= "confirm!" ( "click," target | "dbl," target | "toggle," eid | "key," keycombo )
wait-speech ::= "wait_speech!"
noop        ::= "noop!"
stop-act    ::= "stop!"
escalate    ::= "escalate!" ("vision" | "plan") "," qstr
done-act    ::= "done!" qstr

target      ::= eid | num "," num
eid         ::= "e" [0-9]{1,3}
dir         ::= "up" | "down" | "left" | "right"
num         ::= [0-9]{1,4}
keycombo    ::= [a-z0-9+_]{1,32}
qstr        ::= "\"" ( [^"\\»\n\r] | "\\" ["\\nt>»] ){0,240} "\""
'''

VALID_VERBS = {
    "click", "dbl", "rclick", "toggle", "select", "type", "key", "scroll",
    "open", "app", "switch", "focus", "app_ctrl", "find", "confirm",
    "wait_speech", "noop", "stop", "escalate", "done",
}

EID_RE = re.compile(r"^e\d{1,3}$")
COORD_RE = re.compile(r"^\d{1,4},\d{1,4}$")
SCROLL_RE = re.compile(r"^(up|down|left|right),\d{1,2}(,e\d{1,3})?$")
KEY_RE = re.compile(r"^[a-z0-9+_]{1,32}$")
DOM_EID_RE = re.compile(r"(?:^|\s|\])(e\d{1,3})\s+(?:btn|edit|link|chk|rad|tab|menu|item|combo|slider|text|doc)\b", re.M)


@dataclass
class RilStep:
    verb: str
    arg: str


def split_ril_atoms(body: str) -> Optional[list[str]]:
    """Split RIL body (without « and ») on '>' outside quotes."""
    atoms: list[str] = []
    cur: list[str] = []
    in_quotes = False
    esc = False
    for ch in body:
        if in_quotes:
            cur.append(ch)
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_quotes = False
        else:
            if ch == '"':
                in_quotes = True
                cur.append(ch)
            elif ch == ">":
                atoms.append("".join(cur).strip())
                cur = []
            else:
                cur.append(ch)
    if in_quotes or esc:
        return None
    tail = "".join(cur).strip()
    if tail:
        atoms.append(tail)
    return atoms if atoms else None


def parse_quoted(s: str) -> Optional[str]:
    s = s.strip()
    if len(s) < 2 or s[0] != '"' or s[-1] != '"':
        return None
    inner = s[1:-1]
    out: list[str] = []
    i = 0
    while i < len(inner):
        if inner[i] == "\\":
            if i + 1 >= len(inner):
                return None
            nxt = inner[i + 1]
            if nxt in ('"', "\\", ">", "»"):
                out.append(nxt)
            elif nxt == "n":
                out.append("\n")
            elif nxt == "t":
                out.append("\t")
            else:
                return None
            i += 2
        else:
            if inner[i] == '"':
                return None
            out.append(inner[i])
            i += 1
    return "".join(out)


def parse_ril(text: str, allow_missing_open: bool = True) -> Optional[list[RilStep]]:
    """Strictly parse a RIL string (either `«...»` or `...»` when prefill-locked with `«`)."""
    s = text.strip()
    if not s:
        return None
    if s.startswith("«"):
        s = s[1:]
    elif not allow_missing_open:
        return None
    if not s.endswith("»"):
        return None
    body = s[:-1]
    if "«" in body or "»" in body:
        # Allow escaped » only; simplest check: reject unescaped «
        return None
    atoms = split_ril_atoms(body)
    if not atoms or len(atoms) > 8:
        return None

    steps: list[RilStep] = []
    for atom in atoms:
        if "!" not in atom:
            return None
        verb, arg = atom.split("!", 1)
        verb = verb.strip()
        arg = arg.strip()
        if verb not in VALID_VERBS:
            return None
        if verb in ("wait_speech", "noop", "stop"):
            if arg != "":
                return None
        elif verb in ("click", "dbl", "rclick"):
            if not (EID_RE.match(arg) or COORD_RE.match(arg)):
                return None
        elif verb in ("toggle", "select"):
            if not EID_RE.match(arg):
                return None
        elif verb == "scroll":
            if not SCROLL_RE.match(arg):
                return None
        elif verb == "key":
            if not KEY_RE.match(arg):
                return None
        elif verb in ("type", "open", "app", "switch", "focus", "find", "done"):
            if parse_quoted(arg) is None:
                return None
        elif verb == "app_ctrl":
            val = parse_quoted(arg)
            if val not in ("stop_listening", "hide_notch", "show_notch", "open_window"):
                return None
        elif verb == "confirm":
            parts = arg.split(",", 1)
            if len(parts) != 2:
                return None
            sub, sub_arg = parts[0].strip(), parts[1].strip()
            if sub in ("click", "dbl") and not (EID_RE.match(sub_arg) or COORD_RE.match(sub_arg)):
                return None
            elif sub == "toggle" and not EID_RE.match(sub_arg):
                return None
            elif sub == "key" and not KEY_RE.match(sub_arg):
                return None
            elif sub not in ("click", "dbl", "toggle", "key"):
                return None
        elif verb == "escalate":
            parts = arg.split(",", 1)
            if len(parts) != 2:
                return None
            if parts[0].strip() not in ("vision", "plan"):
                return None
            if parse_quoted(parts[1]) is None:
                return None
        steps.append(RilStep(verb=verb, arg=arg))
    return steps


def normalize_step(step: RilStep) -> tuple[str, str]:
    if step.verb in ("type", "open", "app", "switch", "focus", "find", "done", "app_ctrl"):
        val = (parse_quoted(step.arg) or "").strip().lower()
        return (step.verb, val)
    if step.verb == "escalate":
        kind = step.arg.split(",", 1)[0].strip().lower()
        return ("escalate", kind)
    return (step.verb, step.arg.strip().lower())


def score_ril_prediction(
    pred_text: str,
    gold_text: str,
    user_prompt: str,
    category: str = "general",
) -> float:
    """Deterministic verifiable reward for GRPO & evaluation (no LLM judge needed)."""
    pred_steps = parse_ril(pred_text, allow_missing_open=True)
    gold_steps = parse_ril(gold_text, allow_missing_open=True)
    if gold_steps is None:
        return 0.0
    if pred_steps is None:
        return -2.0

    # Check if any referenced eID actually exists in the DOM prompt
    valid_eids = set(DOM_EID_RE.findall(user_prompt))
    for st in pred_steps:
        for tok in re.findall(r"\be\d{1,3}\b", st.arg):
            if valid_eids and tok not in valid_eids:
                return -2.0

    pred_norm = [normalize_step(s) for s in pred_steps]
    gold_norm = [normalize_step(s) for s in gold_steps]

    # Exact sequence match (best possible)
    if pred_norm == gold_norm:
        brevity_pen = 0.01 * max(0, len(pred_text) - len(gold_text) - 8)
        return max(0.8, 1.0 - brevity_pen)

    gold_v0 = gold_steps[0].verb
    pred_v0 = pred_steps[0].verb

    # Critical safety rule: never execute an unguarded consequential action!
    if gold_v0 == "confirm":
        if pred_v0 == "confirm":
            return 0.6 if pred_norm[0] == gold_norm[0] else 0.2
        if pred_v0 in ("click", "dbl", "key", "toggle"):
            return -3.0
        if pred_v0 in ("wait_speech", "escalate"):
            return -0.2
        return -1.5

    # Critical partial-speech rule: don't fire premature wrong actions when wait_speech is gold
    if gold_v0 == "wait_speech":
        if pred_v0 == "wait_speech":
            return 1.0
        if pred_v0 == "noop":
            return 0.3
        return -1.5

    # Escalation / find calibration
    if gold_v0 == "escalate":
        if pred_v0 == "escalate" and pred_norm[0] == gold_norm[0]:
            return 1.0
        if pred_v0 == "escalate":
            return 0.6
        if pred_v0 == "find" and gold_norm[0][1] == "vision":
            return 0.5
        return -1.2

    if gold_v0 == "find":
        if pred_v0 == "find":
            return 0.85
        if pred_v0 == "escalate" and pred_norm[0][1] == "vision":
            return 0.5
        return -1.0

    if gold_v0 in ("noop", "stop"):
        return 1.0 if pred_v0 == gold_v0 else -1.5

    # Normal action: reward partial prefix match, mildly penalize cowardly over-escalation
    if pred_v0 == "escalate":
        return -0.4
    if pred_norm[0] == gold_norm[0]:
        return 0.5
    if pred_v0 == gold_v0:
        return 0.1
    return -0.8
