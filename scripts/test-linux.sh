#!/usr/bin/env bash
# Intended for a disposable Xvfb display and private D-Bus session.
set -euo pipefail
: "${DISPLAY:?Run with dbus-run-session -- xvfb-run -a bash scripts/test-linux.sh}"
: "${DBUS_SESSION_BUS_ADDRESS:?Need private D-Bus session}"
unset WAYLAND_DISPLAY HYPRLAND_INSTANCE_SIGNATURE NIRI_SOCKET SWAYSOCK I3SOCK
export XDG_SESSION_TYPE=x11 GDK_BACKEND=x11
temp=$(mktemp -d)
export XDG_CONFIG_HOME="$temp/config" XDG_DATA_HOME="$temp/data" XDG_RUNTIME_DIR="$temp"
export AT_SPI_BUS_ADDRESS="$DBUS_SESSION_BUS_ADDRESS"
registry=$(find /usr/lib /usr/libexec -name at-spi2-registryd -type f -print -quit 2>/dev/null || true)
test -n "$registry"
"$registry" &
bus=$!
cleanup() {
  if [[ -n ${fixture:-} ]]; then kill "$fixture" || true; fi
  kill "$bus" || true
  rm -rf -- "$temp"
}
trap cleanup EXIT
cargo test --locked --workspace
target/debug/examples/dive4_fixture_bench "$temp/dive4-warm.jsonl"
target/debug/examples/dive4_check "$temp/dive4-warm.jsonl"
cargo test --locked -p parachute-agent --test dive2_loopback -- --ignored --nocapture --test-threads=1
export APPDATA="$temp/parachute-test-interruptions" PARACHUTE_TEST_EXE="$PWD/target/debug/parachute"
mkdir -p "$APPDATA"
cargo test --locked -p parachute-agent --test interruptions -- --ignored
target/debug/parachute arena --trials 20 --live
export PARACHUTE_SANDBOX="$temp/fixture.json"
target/debug/parachute sandbox-window --state-file "$PARACHUTE_SANDBOX" &
fixture=$!
sleep 1
cargo test --locked --workspace isolated_desktop_input_and_capture -- --ignored
python3 scripts/test-linux-navigation.py
python3 -IB scripts/test_linux_atspi.py
python3 -IB scripts/test_linux_touch.py
