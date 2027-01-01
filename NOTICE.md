# Notices

Draft. The licensing and credit wording needs review by counsel before a release.

## Code

The code on this branch began from [BUADive](https://github.com/AliSharjeell/BUADive) v5.0.0 (commit `7f2f305`), under the MIT license. Its notice is kept unchanged in [LICENSE](LICENSE):

> Copyright (c) 2026 Ali Sharjeel

Changes made for Parachute are under the same MIT terms:

> Copyright (c) 2026 Stefano Roman and Parachute contributors

The Parachute released on the `main` branch began from Opensky, and its license names "Saad Kamal and Opensky contributors". No Opensky code is on this branch.

## Inspired by

- [Skydive](https://openai.com/index/meet-skydive/)
- [Opensky](https://github.com/saadkamal/opensky)
- [Freefall](https://github.com/walidboulanouar/freefall)
- [BUADive](https://github.com/AliSharjeell/BUADive)

## Talk (NVIDIA PersonaPlex)

Talk runs NVIDIA PersonaPlex on the person's own computer. Parachute does not ship its weights:
each person downloads [nvidia/personaplex-7b-v1](https://huggingface.co/nvidia/personaplex-7b-v1)
with their own Hugging Face account, after accepting the NVIDIA Open Model License. "Licensed by
NVIDIA Corporation under the NVIDIA Open Model License." PersonaPlex is based on Kyutai's Moshi
(CC-BY-4.0). The helper uses [goyaah](https://github.com/rawheel/goyaah) by Raheel Siddiqui
(MIT), which adapts Kyutai's moshi_mlx (MIT) and Apple's mlx-examples (MIT).

## Fonts

All four are under the SIL Open Font License 1.1, with their license files in `assets/fonts/`.

| Typeface | Used for | License file |
| --- | --- | --- |
| Inter | Everything that is read or pressed | [Inter-LICENSE.txt](assets/fonts/Inter-LICENSE.txt) |
| Zen Dots | Setup headings | [ZenDots-OFL.txt](assets/fonts/ZenDots-OFL.txt) |
| Bruno Ace | One emphasized phrase in a headline | [BrunoAce-OFL.txt](assets/fonts/BrunoAce-OFL.txt) |
| IBM Plex Mono | Keys, addresses and model names | [IBMPlexMono-OFL.txt](assets/fonts/IBMPlexMono-OFL.txt) |

Zen Dots, Bruno Ace and IBM Plex Mono are the Latin subsets from the CollectivIQ brand files, rewritten from WOFF2 to TTF with no change to their outlines. IBM Plex declares the Reserved Font Name "Plex".

## Voice recordings

The two spoken lines in `assets/voice/` ("Dark Mode Activated" and "Light Mode Activated") were generated for this project with the Kokoro-82M model (voice `af_heart`), which is under the Apache License 2.0. They belong with the CollectivIQ brand and are not covered by the MIT license.

## Libraries

- **Rune** (the interface toolkit, pinned at `fe9b5cf`): MIT, Copyright (c) 2026 Anomaly.
- **370 packages from crates.io**, listed with exact versions in `Cargo.lock`. Each declares its license. Most are "MIT OR Apache-2.0" (187) or MIT (64). The rest are Apache-2.0, BSD-3-Clause, ISC, Zlib, Unicode-3.0 and Unlicense, some as alternatives. None was found that restricts redistribution without a permissive alternative.

This list was read from the packages' own manifests on December 30, 2026. Their full license texts are not yet collected into this repository, which a binary release needs.

## Names and artwork

BUADive's logo, pointer and notch artwork, demo recording and documents are not in this repository. The app icon is Parachute's own. The AI Solution logo and the CollectivIQ name belong to their owner and are not covered by the MIT license. The two logo files in `assets/brand/` are shown on the How to use page only.
