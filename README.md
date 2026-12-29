# Hypomnema

A local-first studio for writing interactive notes, textbooks and courses, and publishing them as static
websites. No coding or developer tools required for authors.

![Writing a lesson](docs/guide/demo-writing.gif)

**[See how it works, with pictures](docs/GUIDE.md)**

**Status: early development.** The web studio can turn Markdown notes into lessons, or write them from scratch with
formulas, pictures, tables, code, boxes and simulations that readers can play with. It sorts them into chapters, saves
them to GitHub, and publishes them as a website.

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

### Desktop and Android apps

Downloads are under [Releases](https://github.com/TaH00R/hypomnema/releases). To build them, get the
[Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) and run `pnpm build:wasm` first. `HYPOMNEMA_SERVICE` is the
address of the GitHub service; without it an app has no GitHub features. From `apps/studio-native`:

```sh
export HYPOMNEMA_SERVICE=http://localhost:8787
pnpm build:web && (cd src-tauri && cargo run)                      # open the desktop app
(cd src-tauri && cargo test --lib && cargo run --example smoke)    # check that a page survives a restart
pnpm tauri build                                                   # make installers

export ANDROID_HOME=… NDK_HOME=…
sh prepare-android.sh
pnpm tauri android build --debug --apk --target aarch64
```

To release, raise the version in `src-tauri/tauri.conf.json`, commit, and push a tag such as `v0.1.0`. GitHub builds
everything into a draft release. Deploy the GitHub service first if it has changed.

### GitHub service

Holds the GitHub App's secret so the browser never does (D13), and connects people who edit together (D27). Put
`GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` in `services/github/.env`, which Git ignores. The app needs the callback
URL `http://localhost:8787/callback` and *Contents: read and write*. Add *Pages: read and write* to let the studio turn
websites on by itself (D18).

```sh
pnpm --filter @hypomnema/github dev     # for `pnpm dev`
pnpm --filter @hypomnema/github test    # uses a fake GitHub and needs no credentials
```

### Put it online

The studio and the service run together on Cloudflare's free plan (D28). From `services/github`, after `pnpm build:wasm`:

```sh
pnpm exec wrangler login
pnpm run deploy                       # builds the studio, puts both online and prints the address
pnpm exec wrangler secret bulk .env   # gives the service the app's ID and secret
```

Then add `https://<address>/callback` to the callback URLs of the GitHub App. Everyone who should save or edit together
needs write access to the repository on GitHub. `pnpm run deploy` again updates it.

A build elsewhere shows GitHub features only if `BROKER_URL` is the address of such a service.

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
services/github/   signs people in to GitHub, makes commits, connects people who edit together
tests/parity/      native output that the browser must reproduce exactly
tests/fixtures/    sample source files shared by all implementations
docs/              decisions and design notes
```
