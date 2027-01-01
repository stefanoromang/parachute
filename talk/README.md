# Talk

`parachute_talk.py` is the helper Parachute runs for **Talk**: a spoken conversation with
NVIDIA PersonaPlex on this computer. Parachute starts it when Talk opens and closes its input
when Talk closes, which ends it. It prints one JSON line per event (`ready`, `words`,
`level`, `ended`) and nothing else on standard output.

It needs, on an Apple silicon Mac:

- `~/.parachute/talk/.venv`: Python 3.12 with [goyaah](https://github.com/rawheel/goyaah)
  (MIT, the MLX port of PersonaPlex) and `sounddevice`.
- `~/.parachute/talk/parachute_talk.py`: this file.
- `~/.cache/goyaah/personaplex-7b-v1`: NVIDIA's weights, converted by `goyaah-convert --bits 8`.
  They come from [nvidia/personaplex-7b-v1](https://huggingface.co/nvidia/personaplex-7b-v1)
  under the NVIDIA Open Model License; each person downloads them with their own Hugging Face
  account after accepting it. Parachute does not ship or redistribute them.

The helper gets no keys, no settings and `HF_HUB_OFFLINE=1`, so it makes no network request.
It never sees the screen and never sends input to the desktop.
