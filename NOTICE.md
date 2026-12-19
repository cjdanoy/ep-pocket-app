# Licenses

EP Pocket is free software: you can redistribute it and/or modify it under the terms of the
GNU General Public License, version 3 or (at your option) any later version. See `LICENSE`.
Copyright (C) 2026 Christian Danoy.

The app's complete source is in `source/`. Third-party parts in the published APK:

| Part | License | Source |
|---|---|---|
| Ableton Link (Link Audio) | GPL-2.0-or-later | `third_party/ableton-link-fd3cc12-src.tar.gz` (commit fd3cc12, with asio-standalone); github.com/Ableton/link |
| asio (standalone, bundled with Link) | Boost Software License 1.0 | inside the Link tarball |
| demucs.cpp (stem splitting) | MIT | github.com/sevagh/demucs.cpp, commit 4edae49 |
| Eigen (used by demucs.cpp) | MPL-2.0 | gitlab.com/libeigen/eigen, commit dd8c71e6 |
| Demucs v4 model weights (downloaded in the app, not bundled) | MIT (Meta Platforms) | github.com/facebookresearch/demucs; ggml conversion: huggingface.co/datasets/Retrobear/demucs.cpp |

The EP-133 file-transfer code follows the protocol notes in kmorrill/ep-series-sysex (MIT).
The SP-1 pack format follows dombeef/te-sp-1-stem-packer-player (Apache-2.0).
Not made by or affiliated with teenage engineering, rabbit, Ableton or Meta.

The Pocket Pixel font (app/assets/PocketPixel.ttf) was drawn for EP Pocket and is under the same GPL-3.0-or-later license.

## whisper.cpp
EP Pocket's offline voice engine uses whisper.cpp (https://github.com/ggml-org/whisper.cpp, MIT License, Copyright (c) 2023-2024 The ggml authors), built from commit 96ec4d9823e9d0211944172da35f9f29134af990 (v1.9.6). The tiny English model (ggml-tiny.en.bin, MIT) is downloaded on the device on first use from huggingface.co/ggerganov/whisper.cpp.

## libpo32
EP Pocket's PO-32 Tonic transfers and drum previews use libpo32 (https://github.com/larme/libpo32, MIT License, Copyright (c) 2026 Eric Lewis), built from commit 2fb860cc0ded7ffec3fc1a4929573fad82ef29d9.
