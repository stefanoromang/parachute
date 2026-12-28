#!/bin/bash
# Will a Mac that allowed the first app still allow the second?
#
# macOS remembers a permission by the first app's designated requirement. The
# second app keeps the permission only if it meets that same requirement.
#
#   scripts/check-mac-identity.sh <the app people have> <the app they get next>
set -euo pipefail

old=${1:?Name the app people have now.}
new=${2:?Name the app they would get next.}

requirement=$(codesign --display --requirements - "$old" 2>&1 |
  sed -En 's/^(# )?designated => //p')
if [ -z "$requirement" ]; then
  echo "$old has no designated requirement. Is it signed?" >&2
  exit 1
fi
case "$requirement" in
  *cdhash*)
    echo "The requirement of $old is a hash of that one build, so it changes with every build:" >&2
    echo "  $requirement" >&2
    echo "Sign it with the Parachute identity (scripts/make-mac-identity.sh)." >&2
    exit 1
    ;;
esac
if ! codesign --verify -R="$requirement" "$new" 2> /dev/null; then
  echo "$new doesn't meet the requirement of $old, so macOS would ask for every permission again:" >&2
  echo "  $requirement" >&2
  exit 1
fi
echo "Same requirement: $requirement"
