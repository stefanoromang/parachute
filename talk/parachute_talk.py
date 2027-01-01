"""Parachute Talk: a spoken conversation with NVIDIA PersonaPlex, on this Mac only.

Parachute starts this helper when the person opens Talk and stops it when they close it.
It reads the microphone, runs PersonaPlex (the goyaah MLX port), plays the reply through
the speaker, and prints one JSON line per event on stdout for Parachute to show:

    {"event": "ready"}                       the conversation can start
    {"event": "words", "text": "Hi"}         what PersonaPlex is saying, piece by piece
    {"event": "level", "you": 0.12}          the microphone level, for the listening meter
    {"event": "ended", "why": "..."}         it stopped (closed, no model, no microphone, error)

It never opens a network connection, reads or writes a file other than the model, sends
input to the desktop, or sees the screen. Closing stdin ends the conversation.
"""
from __future__ import annotations

import argparse
import json
import queue
import sys
import threading

import numpy as np

SAMPLE_RATE = 24000
FRAME = 1920  # 80 ms at 24 kHz

# What PersonaPlex is told about itself. It talks; it cannot act. Without this it offers to
# "find files and run errands", which Talk can't do.
PROMPT = (
    "You are Parachute, a friendly voice companion made by the AI Solutions team at CollectivIQ. "
    "You are having a spoken conversation. You can chat, explain things and help someone think. "
    "You cannot see the screen, open apps, click, type, send messages, buy or delete anything, "
    "and you cannot remember anything after this conversation ends. If asked to do something on "
    "the computer, say that Parachute can do that when they close Talk and type or say the task. "
    "Keep answers short and natural."
)


# Events go to Parachute on the real stdout; anything else the engine prints (its own log
# lines) is moved to stderr, so Parachute only ever reads our JSON.
EVENTS = sys.stdout
sys.stdout = sys.stderr


def say(event: str, **fields) -> None:
    EVENTS.write(json.dumps({"event": event, **fields}) + "\n")
    EVENTS.flush()


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model-dir", required=True)
    parser.add_argument("--voice", default="NATF2")
    parser.add_argument("--bits", type=int, default=8)
    args = parser.parse_args()

    try:
        import sounddevice as sd
        from goyaah.engine import Engine
        from goyaah.server import Session
    except Exception as e:  # the helper's own environment is incomplete
        say("ended", why=f"setup: {type(e).__name__}: {e}")
        return 2

    try:
        engine = Engine(args.model_dir, bits=args.bits)
    except Exception as e:
        say("ended", why=f"model: {e}")
        return 3

    session = Session(engine, voice=args.voice, prompt=PROMPT, seed=None, record=False)
    session.thread.start()
    session.ready.wait()
    if session.error:
        say("ended", why=f"model: {session.error}")
        return 3

    speaker: queue.Queue[np.ndarray] = queue.Queue(maxsize=64)
    pending = np.zeros(0, dtype=np.float32)

    def mic(indata, frames, time_info, status):
        chunk = indata[:, 0].astype(np.float32).copy()
        session.pcm_in.put(chunk)
        say("level", you=round(float(np.sqrt(np.mean(chunk * chunk))), 3))

    def play(outdata, frames, time_info, status):
        nonlocal pending
        while pending.shape[0] < frames:
            try:
                pending = np.concatenate([pending, speaker.get_nowait()])
            except queue.Empty:
                break
        n = min(frames, pending.shape[0])
        outdata[:n, 0] = pending[:n]
        outdata[n:, 0] = 0
        pending = pending[n:]

    def forward():
        while not session.stop.is_set():
            try:
                pcm = session.pcm_out.get(timeout=0.05)
            except queue.Empty:
                pcm = None
            if pcm is not None:
                try:
                    speaker.put_nowait(pcm)
                except queue.Full:
                    pass  # never let a slow speaker delay listening
            while not session.text_out.empty():
                say("words", text=session.text_out.get_nowait())

    def stdin_closed():
        sys.stdin.read()
        session.stop.set()

    threading.Thread(target=forward, daemon=True).start()
    threading.Thread(target=stdin_closed, daemon=True).start()
    try:
        with sd.InputStream(samplerate=SAMPLE_RATE, channels=1, blocksize=FRAME, dtype="float32", callback=mic), \
             sd.OutputStream(samplerate=SAMPLE_RATE, channels=1, blocksize=FRAME, dtype="float32", callback=play):
            say("ready")
            session.stop.wait()
    except Exception as e:
        session.stop.set()
        say("ended", why=f"audio: {e}")
        return 4
    say("ended", why=session.error or "closed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
