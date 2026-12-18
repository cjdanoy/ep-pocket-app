#!/bin/bash
# Fetches the pinned third-party native sources into $1.
set -euo pipefail
D="$1"; mkdir -p "$D"
LINK_REF=fd3cc12552995f16dd91109b4122fd02d8594f9f
DEMUCS_REF=4edae497a114de1ccb17ac9b4a2b8fc0144714d7
if [ ! -d "$D/link" ]; then
  git clone -q https://github.com/Ableton/link "$D/link"; git -C "$D/link" checkout -q $LINK_REF
  git -C "$D/link" submodule update -q --init --depth 1
fi
if [ ! -d "$D/demucs.cpp" ]; then
  git clone -q https://github.com/sevagh/demucs.cpp "$D/demucs.cpp"; git -C "$D/demucs.cpp" checkout -q $DEMUCS_REF
  git -C "$D/demucs.cpp" submodule update -q --init vendor/eigen
fi
