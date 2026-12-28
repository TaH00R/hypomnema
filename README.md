# HYPOMNEMA

A local-first studio for writing interactive notes, textbooks and courses, and publishing them as static
websites. No coding or developer tools required for authors.

**Status: early development.** Only the source-format crate exists; there is no usable app yet.

- [Product scope](HYPOMNEMA_FULL_SCOPE.md): what we are building
- [Development plan](PLAN.md): order of work and current tasks
- [Decisions](docs/DECISIONS.md): technical choices and open questions

## Development

Requires stable Rust with the WASM target: `rustup target add wasm32-unknown-unknown`

```sh
cargo fmt --all --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
cargo build -p hypomnema-schema --target wasm32-unknown-unknown --locked
```

## Layout

```text
crates/schema/     source format: types, canonical JSON, validation
tests/fixtures/    sample source files shared by all implementations
docs/              decisions and design notes
```
