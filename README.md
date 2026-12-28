# HYPOMNEMA

A local-first studio for writing interactive notes, textbooks and courses, and publishing them as static
websites. No coding or developer tools required for authors.

**Status: early development.** Only the source format and its browser bindings exist; there is no usable
app yet.

- [Product scope](HYPOMNEMA_FULL_SCOPE.md): what we are building
- [Development plan](PLAN.md): order of work and current tasks
- [Decisions](docs/DECISIONS.md): technical choices and open questions

## Development

Requires stable Rust with the WASM target (`rustup target add wasm32-unknown-unknown`), Node and pnpm.

First-time setup:

```sh
pnpm install
pnpm --filter @hypomnema/core exec playwright install chromium
```

Checks. `pnpm build:wasm` must run before the two after it; the first run also installs `wasm-bindgen` into `.tools/`:

```sh
cargo fmt --all --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
cargo build -p hypomnema-schema -p hypomnema-wasm --target wasm32-unknown-unknown --locked
pnpm build:wasm
pnpm typecheck
pnpm test
```

`cargo test` also regenerates the TypeScript types in `packages/core/src/generated`; commit them with the Rust
change. If core output changes on purpose, run `UPDATE_GOLDEN=1 cargo test -p hypomnema-wasm` and review the diff
of `tests/parity/expected.json`.

## Layout

```text
crates/schema/     source format: types, canonical JSON, validation
crates/wasm/       browser bindings for the core
packages/core/     typed TypeScript access to the bindings
tests/parity/      native output that the browser must reproduce exactly
tests/fixtures/    sample source files shared by all implementations
docs/              decisions and design notes
```
