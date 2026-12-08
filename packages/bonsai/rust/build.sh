#!/bin/sh
# Builds the WebAssembly module into ../wasm. Needs Rust with the wasm32 target and
# wasm-bindgen-cli 0.2.130 (WASM_BINDGEN overrides the binary).
set -eu
cd "$(dirname "$0")"
cargo build --release --target wasm32-unknown-unknown
"${WASM_BINDGEN:-wasm-bindgen}" --target web --out-dir ../wasm --out-name bonsai \
  target/wasm32-unknown-unknown/release/zecblock_bonsai_wasm.wasm
if command -v wasm-opt >/dev/null 2>&1; then
  wasm-opt -Os --enable-bulk-memory --enable-nontrapping-float-to-int -o ../wasm/bonsai_bg.wasm ../wasm/bonsai_bg.wasm
fi
