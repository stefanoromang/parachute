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
  local status=$?
  if [[ $status != 0 ]]; then
    for service in reader dispatcher wm; do
      if [[ -n ${!service:-} ]] && kill -0 "${!service}" 2>/dev/null; then echo "[everyday] $service alive" >&2;
      else echo "[everyday] $service not running" >&2; fi
    done
  fi
  kill "$wm" ${reader:+"$reader"} ${dispatcher:+"$dispatcher"} 2>/dev/null || :
  if [[ -n ${audio:-} ]]; then pulseaudio --kill || :; fi
}
trap cleanup EXIT
# Select a null sink, not the VM's default sound device. Speech Dispatcher
# and Orca still generate the utterance from the application's AT-SPI events.
pulseaudio -n --start --exit-idle-time=-1 -L module-native-protocol-unix -L 'module-null-sink sink_name=fixture'
audio=1
export PULSE_SERVER="unix:$XDG_RUNTIME_DIR/pulse/native" PULSE_SINK=fixture
export SPEECHD_ADDRESS="unix_socket:$XDG_RUNTIME_DIR/speech.sock"
speech-dispatcher --run-single --timeout 0 --socket-path "$XDG_RUNTIME_DIR/speech.sock" >"$HOME/dispatcher.log" 2>&1 &
dispatcher=$!
node -e 'const {statSync}=require("node:fs"), end=Date.now()+5000;
  (function ready(){ if (statSync(process.env.XDG_RUNTIME_DIR+"/speech.sock", {throwIfNoEntry:false})?.isSocket()) return;
    if (Date.now()>=end) throw Error("No Speech Dispatcher socket"); setTimeout(ready,40); })()'
# Openbox has no GNOME session to enable the toolkit bridge before Electron starts.
# Chromium 156 checks ACCESSIBILITY_ENABLED, then org.a11y.Status.IsEnabled.
# https://github.com/chromium/chromium/blob/156.0.8078.129/ui/accessibility/platform/atk_util_auralinux.cc
export GTK_MODULES=atk-bridge ACCESSIBILITY_ENABLED=1
bus=(gdbus call --session --dest org.a11y.Bus --object-path /org/a11y/bus)
"${bus[@]}" --method org.freedesktop.DBus.Properties.Set org.a11y.Status IsEnabled '<true>' >/dev/null
test "$("${bus[@]}" --method org.freedesktop.DBus.Properties.Get org.a11y.Status IsEnabled)" = '(<true>,)'
echo '[everyday] Private accessibility bus: toolkit enabled.'
# Use the same disposable desktop while the GTK fixture has the foreground to itself.
node --test scripts/x11-wait-gone.js
# Orca 42 orca_bin.py.in enables debug for --debug-file; speech._speak and
# EventManager._processObjectEvent log at LEVEL_INFO. Flush its own stream,
# not a script(1) PTY with a closed stdin. $reader is the actual Orca process.
# https://github.com/GNOME/orca/tree/ORCA_42_0/src/orca
mkdir -m 700 "$HOME/reader-prefs"
cat >"$HOME/reader-prefs/orca-customizations.py" <<'PY'
from orca import debug
debug.debugLevel = debug.LEVEL_INFO
debug.debugFile.reconfigure(line_buffering=True)
PY
(ulimit -f 32768; exec /usr/bin/orca --user-prefs="$HOME/reader-prefs" --enable=speech --disable=braille --debug-file="$HOME/orca.log" </dev/null >/dev/null 2>&1) &
reader=$!
for ((i=0; i<100; i++)); do
  kill -0 "$reader"
  if grep -Fq 'ORCA: Starting ATSPI registry.' "$HOME/orca.log" 2>/dev/null; then break; fi
  sleep 0.1
done
grep -Fq 'ORCA: Starting ATSPI registry.' "$HOME/orca.log" || {
  echo '[everyday] No flushed Orca registry startup marker.' >&2; exit 1;
}
echo '[everyday] Private speech socket and Orca registry loop ready; starting Electron. No audio or transcript will be uploaded.'
LANGUAGE=zh_CN:zh node scripts/run-window.js smoke-everyday
