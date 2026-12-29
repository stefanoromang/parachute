#!/bin/bash
# One isolated Jammy desktop. No global input, real audio device or saved AT transcript.
set -euo pipefail
node -e 'require("./scripts/x11-capture").checkXvfb(process.env)'
test "$(id -u)" -ne 0
test "${XDG_RUNTIME_DIR:?}" = "$HOME/run"
test -n "${DBUS_SESSION_BUS_ADDRESS:?}"
umask 077
openbox >"$HOME/openbox.log" 2>&1 &
wm=$!
cleanup() {
  kill "$wm" ${reader:+"$reader"} ${dispatcher:+"$dispatcher"} 2>/dev/null || :
  if [[ -n ${audio:-} ]]; then pulseaudio --kill || :; fi
}
trap cleanup EXIT
# Select a null sink, not the VM's default sound device. Speech Dispatcher
# and Orca still generate the utterance from the application's AT-SPI events.
pulseaudio -n --start --exit-idle-time=-1 -L module-native-protocol-unix -L 'module-null-sink sink_name=fixture'
audio=1
export PULSE_SERVER="unix:$XDG_RUNTIME_DIR/pulse/native" PULSE_SINK=fixture
speech-dispatcher --run-daemon --timeout 0 --pid-file "$HOME/dispatcher.pid"
pid=$(cat "$HOME/dispatcher.pid")
[[ $pid =~ ^[1-9][0-9]*$ ]]
dispatcher=$pid
export GTK_MODULES=atk-bridge
# Bound the private debug log. The probe reads only Orca's own speech output.
(ulimit -f 32768; exec orca --enable=speech --disable=braille --debug-file="$HOME/orca.log") >"$HOME/orca-console.log" 2>&1 &
reader=$!
node scripts/run-window.js smoke-everyday
