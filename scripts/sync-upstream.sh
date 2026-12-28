#!/bin/bash
# Brings Opensky's newest changes into Parachute.
#
# A renamed copy of every Opensky snapshot is kept on the "vendor" branch, and
# this branch merges from there. Both sides of the merge then use the new name,
# so a line conflicts only when Opensky and Parachute really changed it both.
#
#   scripts/sync-upstream.sh [upstream ref, default upstream/main]
set -euo pipefail

ref=${1:-upstream/main}
root=$(git rev-parse --show-toplevel)
cd "$root"

if [ -n "$(git status --porcelain)" ]; then
  echo "Commit or stash your changes first. A merge on top of them could lose them." >&2
  exit 1
fi
branch=$(git branch --show-current)
if [ -z "$branch" ] || [ "$branch" = vendor ]; then
  echo "Switch to the branch that should receive Opensky's changes first." >&2
  exit 1
fi
commit=$(git rev-parse --verify --quiet "$ref^{commit}") || {
  echo "There is no $ref here. Try: git fetch upstream" >&2
  exit 1
}

work=$(mktemp -d)
finish() {
  git worktree remove --force "$work/tree" > /dev/null 2>&1 || true
  rm -rf "$work"
}
trap finish EXIT

# The tools of this branch, not of the snapshot, do the renaming.
cp scripts/rename.js "$work/rename.js"
if [ -f packaging/name-allow.txt ]; then
  cp packaging/name-allow.txt "$work/allow.txt"
else
  : > "$work/allow.txt"
fi
removed="$work/removed.txt"
if [ -f packaging/removed-paths.txt ]; then
  cp packaging/removed-paths.txt "$removed"
else
  : > "$removed"
fi

before=$(git rev-parse --verify --quiet refs/heads/vendor || true)
# Rename the snapshot again every time, and compare the result. Whether vendor
# already has this Opensky commit isn't enough: the rename itself can change.
git worktree add --quiet --detach "$work/tree" "$commit"
plain=()
if [ -n "${PARACHUTE_RENAME_PLAIN:-}" ]; then
  plain=(--plain)
elif [ -d node_modules ]; then
  # The formatter comes from this checkout. Nothing is installed.
  ln -s "$root/node_modules" "$work/tree/node_modules"
fi
node "$work/rename.js" "$work/tree" --allow "$work/allow.txt" ${plain[@]+"${plain[@]}"}
rm -f "$work/tree/node_modules"
git -C "$work/tree" add -A
tree=$(git -C "$work/tree" write-tree)
git worktree remove --force "$work/tree"

if [ -n "$before" ] && [ "$(git rev-parse "$before^{tree}")" = "$tree" ] &&
  git merge-base --is-ancestor "$commit" "$before"; then
  echo "vendor already has $ref, renamed the same way."
else
  parents=(-p "$commit")
  if [ -n "$before" ]; then
    parents=(-p "$before")
    git merge-base --is-ancestor "$commit" "$before" || parents+=(-p "$commit")
  fi
  made=$(git commit-tree "$tree" "${parents[@]}" \
    -m "Opensky $(git rev-parse --short "$commit"), renamed")
  git update-ref refs/heads/vendor "$made"
  echo "vendor is now Opensky $(git rev-parse --short "$commit"), renamed."
fi

if git merge --no-edit vendor; then
  exit 0
fi

# What Parachute removed on purpose stays removed, even if Opensky changed it.
left=0
while IFS= read -r file; do
  [ -n "$file" ] || continue
  gone=""
  while IFS= read -r path; do
    [ -n "$path" ] || continue
    case "$file" in "$path" | "${path%/}"/*) gone=1 ;; esac
  done < "$removed"
  if [ -n "$gone" ]; then
    git rm --quiet --force -- "$file"
  else
    left=1
  fi
done < <(git diff --name-only --diff-filter=U)

if [ "$left" = 1 ]; then
  echo "These files need a decision. Fix them, then: git commit" >&2
  git diff --name-only --diff-filter=U >&2
  exit 1
fi
git commit --quiet --no-edit
echo "Merged. The only conflicts were in files Parachute removed."
