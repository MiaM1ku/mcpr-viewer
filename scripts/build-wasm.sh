#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.cargo/bin:$PATH"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="$ROOT_DIR/src/wasm"

mkdir -p "$OUT_DIR"

cargo build \
  --manifest-path "$ROOT_DIR/Cargo.toml" \
  -p mcpr-core \
  --target wasm32-unknown-unknown \
  --release

wasm-bindgen \
  --target web \
  --out-dir "$OUT_DIR" \
  --out-name mcpr_core \
  "$ROOT_DIR/target/wasm32-unknown-unknown/release/mcpr_core.wasm"

ls -lh "$OUT_DIR/mcpr_core_bg.wasm"
