#!/usr/bin/env python3
"""Turns a copy of BUADive into Parachute: names, paths, variables and IDs.

Running it twice changes nothing. Every new BUADive release is renamed with
this tool before it is merged, so both sides of the merge use the new name.

    python3 scripts/rename-parachute.py [folder]           rename in place
    python3 scripts/rename-parachute.py --check [folder]   exit 1 if an old name is left
"""
import os
import re
import sys
from pathlib import Path

# The licence and the font licence are never edited. The tool and its test have
# to spell the old name to find it.
# Not part of the product: git's own data, working notes and nested worktrees. Never read or changed.
PRIVATE = {".git", ".superpowers", ".worktrees"}

KEEP_FILES = {
    "LICENSE",
    "assets/fonts/Inter-LICENSE.txt",
    "packaging/name-allow.txt",
    "scripts/rename-parachute.py",
    "scripts/test_rename_parachute.py",
}
ALLOW = "packaging/name-allow.txt"

# Longest and most specific first. "BUA" alone is his short form of the name.
RULES = [
    (re.compile(rb"com\.buadive\.app"), b"ai.collectiviq.parachute"),
    (re.compile(rb"BUA[_ -]?DIVE"), b"PARACHUTE"),
    (re.compile(rb"B[Uu][Aa][ _-]?Dive"), b"Parachute"),
    (re.compile(rb"bua[ _-]?dive"), b"parachute"),
    (re.compile(rb"(?<![A-Za-z0-9])BUA_(?=[A-Z0-9])"), b"PARACHUTE_"),
    (re.compile(rb"(?<![A-Za-z0-9])BUA(?![A-Za-z0-9])"), b"Parachute"),
    # Lower case, as a whole word or the first part of a compound: bua-instance, bua_logo.
    (re.compile(rb"(?<![A-Za-z0-9_])bua(?![A-Za-z0-9])"), b"parachute"),
]
LEFT = re.compile(rb"bua[ _-]?dive|(?<![A-Za-z0-9_])bua(?![A-Za-z0-9])", re.I)


def rename(data: bytes) -> bytes:
    for pattern, new in RULES:
        data = pattern.sub(new, data)
    return data


def sort_lock(data: bytes) -> bytes:
    """Cargo keeps Cargo.lock in package-name order, and each dependency list too.

    `cargo --locked` refuses a lockfile it would rewrite, so the rename restores both orders.
    """
    head, mark, rest = data.partition(b"[[package]]\n")
    if not mark:
        return data
    blocks = []
    for block in (mark + rest).split(b"\n[[package]]\n"):
        block = block if block.startswith(b"[[package]]\n") else b"[[package]]\n" + block
        body, opened, deps = block.partition(b"dependencies = [\n")
        if opened:
            items, closed, tail = deps.partition(b"]")
            block = body + opened + b"".join(sorted(items.splitlines(keepends=True))) + closed + tail
        blocks.append(block.rstrip(b"\n"))

    def key(block):
        field = lambda name: next(l.split(b'"')[1] for l in block.split(b"\n") if l.startswith(name + b" = "))
        # Cargo orders by name, then by version number: 0.2.1 comes before 0.101.0.
        number = [int(n) if n.isdigit() else 0 for n in re.split(rb"[.+-]", field(b"version"))[:3]]
        return field(b"name"), number, field(b"version")

    return head + b"\n\n".join(sorted(blocks, key=key)) + (b"\n" if data.endswith(b"\n") else b"")


def walk(root: Path):
    """Every real file and folder under root, deepest first. Never private folders, never through a link."""
    found = []
    for folder, dirs, files in os.walk(root, followlinks=False):
        dirs[:] = [d for d in dirs if d not in PRIVATE and not (Path(folder) / d).is_symlink()]
        here = Path(folder)
        found += [here / name for name in files if not (here / name).is_symlink()]
        found += [here / name for name in dirs]
    return sorted(found, key=lambda p: (-len(p.parts), p.as_posix()))


def allowed(root: Path):
    """path<TAB>text lines: on that path, a line containing that text keeps the old name."""
    file = root / ALLOW
    if not file.is_file():
        return {}
    keep = {}
    for line in file.read_text().splitlines():
        if line and not line.startswith("#") and "\t" in line:
            path, text = line.split("\t", 1)
            keep.setdefault(path, []).append(text.encode())
    return keep


def is_text(data: bytes) -> bool:
    return b"\0" not in data


def main(argv):
    check = "--check" in argv
    folders = [a for a in argv if not a.startswith("--")]
    root = Path(folders[0] if folders else ".").resolve()
    keep = allowed(root)
    paths = walk(root)
    rel = lambda p: p.relative_to(root).as_posix()

    if check:
        left = []
        for path in paths:
            name = rel(path)
            if name in KEEP_FILES:
                continue
            if LEFT.search(path.name.encode()):
                left.append(name)
            if not path.is_file():
                continue
            data = path.read_bytes()
            if not is_text(data):
                continue
            for number, line in enumerate(data.split(b"\n"), 1):
                if LEFT.search(line) and not any(text in line for text in keep.get(name, [])):
                    left.append(f"{name}:{number}")
        if left:
            print("\n".join(sorted(left)))
        return 1 if left else 0

    # Refuse before touching anything if a renamed path would land on an existing one.
    moves = []
    for path in paths:
        new = rename(path.name.encode()).decode()
        if new != path.name and rel(path) not in KEEP_FILES:
            target = Path(rename(rel(path.parent).encode()).decode()) / new
            if (root / target).exists() or (path.parent / new).exists():
                print(f"Refusing to overwrite {target.as_posix()}", file=sys.stderr)
                return 1
            moves.append((path, new))

    changed = 0
    for path in paths:
        name = rel(path)
        if not path.is_file() or name in KEEP_FILES:
            continue
        data = path.read_bytes()
        if not is_text(data):
            continue
        # The allow list names a file as it is called after the rename.
        kept = keep.get(rename(name.encode()).decode(), [])
        lines = data.split(b"\n")
        new = b"\n".join(line if any(text in line for text in kept) else rename(line) for line in lines)
        if path.name == "Cargo.lock":
            new = sort_lock(new)
        if new != data:
            path.write_bytes(new)
            changed += 1

    # Deepest first, so a renamed folder never invalidates a path still to be moved.
    for path, new in moves:
        path.rename(path.parent / new)

    plural = lambda n, word: f"{n} {word}{'' if n == 1 else 's'}"
    print(f"{plural(changed, 'file')} changed, {plural(len(moves), 'path')} renamed")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
