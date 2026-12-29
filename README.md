# HYPOMNEMA

A local-first studio for writing interactive notes, textbooks and courses, and publishing them as static
websites. No coding or developer tools required for authors.

![Writing a lesson](docs/guide/demo-writing.gif)

**[See how it works, with pictures](docs/GUIDE.md)**

**Status: early development.** The web studio can turn Markdown notes into lessons, or write them from scratch with
formulas, pictures, tables, code and boxes. It sorts them into chapters, saves them to GitHub, and publishes them as a
website. A simulation engine exists but has no interface yet.

- [Guide](docs/GUIDE.md): how to use it
- [Product scope](HYPOMNEMA_FULL_SCOPE.md): what we are building
- [Development plan](PLAN.md): order of work and current tasks
- [Decisions](docs/DECISIONS.md): technical choices and open questions
- [Threat model](docs/THREAT_MODEL.md): what we defend against, how, and which test covers it

## Development

Requires stable Rust with the WASM target (`rustup target add wasm32-unknown-unknown`), Node and pnpm.

First-time setup:

```sh
pnpm install
pnpm --filter @hypomnema/core exec playwright install chromium firefox webkit
```

WebKit does not start on every Linux; run `BROWSERS=chromium,firefox pnpm test` there. CI covers all three.

Run the studio with `pnpm build:wasm && pnpm dev`, then open the address it prints.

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
of the JSON files in `tests/parity`.

### Native app

Needs the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). Build the web studio first, because the
app contains a copy of it:

```sh
pnpm --filter @hypomnema/studio-web build
cd apps/studio-native/src-tauri
cargo run                    # open the desktop app
cargo run --example smoke    # check that a page survives a restart
```

Android, from `apps/studio-native` with `ANDROID_HOME` and `NDK_HOME` set:

```sh
pnpm tauri android init --skip-targets-install
pnpm tauri android build --debug --apk --target aarch64
```

### GitHub broker

Holds the GitHub App's secret so the browser never does (D13). Put `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`
in `services/github-auth/.env`, which Git ignores, then run it from that folder with `cargo run`. The app needs
the callback URL `http://localhost:8787/callback` and *Contents: read and write*. Add *Pages: read and write* to let the studio turn websites on by itself (D18). Other settings are in
`src/config.rs`. Its tests use a fake GitHub and need no credentials.

`pnpm dev` uses this local broker. A build shows GitHub features only if `BROKER_URL` is set.

## Layout

```text
apps/studio-native/ desktop and Android shell around the web studio
apps/studio-web/   the browser editor
crates/document/   project tree, structural edits, layout detection
crates/math/       math expressions with exact derivatives
crates/schema/     source format: types, canonical JSON, validation
crates/simulation/ bounded, repeatable simulation graphs
crates/wasm/       browser bindings for the core
packages/core/     typed TypeScript access to the bindings
packages/sandbox/  runs JavaScript and Python examples in isolation
packages/renderer/ turns a page into HTML, for preview and published pages
services/github-auth/ signs people in to GitHub and makes commits
tests/parity/      native output that the browser must reproduce exactly
tests/fixtures/    sample source files shared by all implementations
docs/              decisions and design notes
```
