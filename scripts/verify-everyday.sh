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
export GTK_MODULES=atk-bridge
# Orca 42 opens its debug file with Python's defaults and does not flush each
# line on a regular file. A private PTY gives it line buffering; script -f
# flushes the capture without parsing, fabricating or publishing its contents.
(ulimit -f 32768; exec script -qefc 'exec orca --enable=speech --disable=braille --debug-file=/dev/tty' "$HOME/orca.log" </dev/null >/dev/null) &
reader=$!
echo '[everyday] Private speech socket ready; starting Electron. No audio or transcript will be uploaded.'
LANGUAGE=zh_CN:zh node scripts/run-window.js smoke-everyday
