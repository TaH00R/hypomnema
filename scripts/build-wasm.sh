#!/bin/sh
# Builds the browser bindings into packages/core/src/wasm, and the player for websites.
set -eu
cd "$(dirname "$0")/.."
version=$(sed -n '/^name = "wasm-bindgen"$/{n;s/^version = "\(.*\)"$/\1/p;}' Cargo.lock)
if [ "$(.tools/bin/wasm-bindgen --version 2>/dev/null)" != "wasm-bindgen $version" ]; then
  cargo install wasm-bindgen-cli --version "$version" --locked --root .tools
fi
cargo build -p hypomnema-wasm -p hypomnema-player --release --target wasm32-unknown-unknown --locked
bind() {
  .tools/bin/wasm-bindgen --target web --remove-name-section --out-dir "$2" \
    "target/wasm32-unknown-unknown/release/$1.wasm"
}
bind hypomnema_wasm packages/core/src/wasm
# The script for published websites, which the studio puts into them.
bind hypomnema_player packages/player/src/wasm
pnpm --silent --filter @hypomnema/player build
