#!/usr/bin/env python3
"""Preview or install Parachute shortcuts in a loaded Hyprland Lua include."""
import argparse
import json
import os
from pathlib import Path
import stat
import subprocess
import tempfile

BEGIN = "-- BEGIN Parachute shortcuts"
END = "-- END Parachute shortcuts"
CONTROL = '"$HOME/.local/bin/parachute" control '
CONTROL_LINE = f"    local control = '{CONTROL}'"
ACTIONS = (
    ("toggle_notch", "toggle-mic", "Space", 65, "Parachute microphone"),
    ("dive_lens", "lens", "L", 46, "Parachute Lens"),
    ("emergency_stop", "stop", "Escape", 9, "Stop Parachute"),
)
MODIFIERS = (
    ("Alt+Shift", 9), ("Super+Shift", 65), ("Ctrl+Alt+Shift", 13),
    ("Super+Alt+Shift", 73), ("Super+Ctrl+Shift", 69),
)


def occupied(bind, mask, key, code):
    if bind.get("submap") and not bind.get("submap_universal"):
        return False
    if bind.get("catch_all"):
        return True
    same_key = (bind["key"].casefold() in (key.casefold(), f"code:{code}")
                or bind["keycode"] == code)
    return same_key and (bind["modmask"] == mask or bind.get("ignore_mods"))


def binding_line(mods, key, command, label):
    chord = mods.upper().replace("+", " + ") + " + " + key
    return (f'    hl.bind("{chord}", hl.dsp.exec_cmd(control .. "{command}"), '
            f'{{ description = "{label}" }})')


def unmanaged(block, binds):
    lines = set(block.splitlines())
    managed = {
        label: (mask, key, code, CONTROL + command)
        for _, command, key, code, label in ACTIONS
        for mods, mask in MODIFIERS
        if CONTROL_LINE in lines and binding_line(mods, key, command, label) in lines
    }
    for bind in binds:
        label = bind.get("description", "")
        if label in managed:
            mask, key, code, command = managed[label]
            if (bind.get("dispatcher") == "exec" and bind.get("arg") == command
                    and bind["modmask"] == mask and bind["key"].casefold() == key.casefold()
                    and bind["keycode"] in (0, code)
                    and not any(bind.get(flag) for flag in ("submap", "ignore_mods", "catch_all", "release"))):
                # Only one live binding can belong to this action. A duplicate
                # must still reserve the chord, even if its command is identical.
                del managed[label]
                continue
        elif not block and any(label == action[-1] for action in ACTIONS):
            raise ValueError(f"{label} already exists outside the managed block")
        yield bind


def plan(lua, settings, binds):
    start, marker, rest = lua.partition(BEGIN)
    block, end, tail = rest.partition(END)
    if bool(marker) != bool(end) or lua.count(BEGIN) > 1 or lua.count(END) != int(bool(end)):
        raise ValueError("Malformed Parachute block. Check the Lua file.")
    existing = list(unmanaged(block, binds))
    lines = [BEGIN, "do", CONTROL_LINE]
    chosen = {}
    for field, command, key, code, label in ACTIONS:
        for mods, mask in MODIFIERS:
            if not any(occupied(b, mask, key, code) for b in existing):
                break
        else:
            raise ValueError(f"No free shortcut for {label}. No files changed.")
        chosen[field] = f"{mods}+{key}"
        lines.append(binding_line(mods, key, command, label))
    lines.extend(["end", END])
    if not marker:
        start += "" if not start or start.endswith("\n") else "\n"
        tail = "\n"
    settings["hotkeys"].update(chosen)
    return start + "\n".join(lines) + tail, chosen


def replace(path, text):
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as handle:
        temp = Path(handle.name)
        try:
            handle.write(text)
            handle.flush()
            os.chmod(temp, stat.S_IMODE(path.stat().st_mode))
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, required=True, help="Loaded Lua include")
    parser.add_argument("--apply", action="store_true", help="Write both files with Parachute closed")
    args = parser.parse_args()
    lua = args.config.resolve(strict=True)
    root = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
    config = (root / "Parachute-Computer/config.json").resolve(strict=True)
    original, raw = lua.read_text(), config.read_text()
    settings = json.loads(raw)
    binds = json.loads(subprocess.check_output(["hyprctl", "-j", "binds"]))
    updated, chosen = plan(original, settings, binds)
    for field, chord in chosen.items():
        print(f"{field} = {chord}")
    if not args.apply:
        print("Preview only. Close Parachute and use --apply to install.")
        return
    if not (Path.home() / ".local/bin/parachute").is_file():
        raise ValueError("Expected ~/.local/bin/parachute")
    subprocess.run(["luac", "-p", "-"], input=updated, text=True, check=True)
    if lua.read_text() != original or config.read_text() != raw:
        raise ValueError("Configuration changed. Preview the shortcuts again.")
    if updated != original:
        replace(lua, updated)
    try:
        if settings != json.loads(raw):
            replace(config, json.dumps(settings, indent=2, ensure_ascii=False) + "\n")
    except OSError:
        if updated != original:
            replace(lua, original)
        raise


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
        raise SystemExit(str(error))
