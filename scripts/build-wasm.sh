#!/bin/sh
# Builds the browser bindings into packages/core/src/wasm.
set -eu
cd "$(dirname "$0")/.."
version=$(sed -n '/^name = "wasm-bindgen"$/{n;s/^version = "\(.*\)"$/\1/p;}' Cargo.lock)
if [ "$(.tools/bin/wasm-bindgen --version 2>/dev/null)" != "wasm-bindgen $version" ]; then
  cargo install wasm-bindgen-cli --version "$version" --locked --root .tools
fi
cargo build -p hypomnema-wasm --release --target wasm32-unknown-unknown --locked
.tools/bin/wasm-bindgen --target web --remove-name-section --out-dir packages/core/src/wasm \
  target/wasm32-unknown-unknown/release/hypomnema_wasm.wasm
