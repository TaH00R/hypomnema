# Decisions

Record choices that would be expensive to reverse. Newest last. Supersede an entry instead of rewriting it.

## Accepted

These are initial working decisions, in effect until a prototype gives a reason to change them.

### D1. Rust owns the source format (2026-12-27)
Parsing, validation, migration and canonical serialization live in `crates/schema`. TypeScript types are
generated from it, and the UI never writes source files with `JSON.stringify`.

### D2. Canonical JSON (2026-12-27)
UTF-8, object keys sorted, two-space indent, one trailing newline, array order preserved. Whole-number
floats are written as integers (`1.0` → `1`) because JavaScript cannot tell them apart; otherwise a trip
through the editor would create false diffs. The integer rewrite stops at 2^53.

### D3. Unknown data is preserved (2026-12-27)
Unknown block types, newer block versions and unknown fields are kept and reported as warnings.
A page whose `schemaVersion` is newer than the engine is an error: it can be kept, but not safely edited.

### D4. IDs are opaque and random (2026-12-27)
IDs match `[A-Za-z0-9_-]{1,64}`. New IDs must be generated randomly, not counted: two authors on separate
branches would both create `b_002`, which breaks block-level merging. IDs like `b_001` remain valid input.

### D5. Pages are private unless marked public (2026-12-27)
A missing `visibility` means `private`, so a mistake hides a page instead of publishing it.

### D6. The core does no I/O (2026-12-27)
Core crates take and return data. Filesystem, network, clock and randomness come through adapters, which
keeps the same code usable in WASM and in tests.

## Open

| # | Question | Leaning | Settled by |
| --- | --- | --- | --- |
| Q1 | Where does static rendering run? | TypeScript renderer everywhere: Node in CI, the app's own webview on desktop/web. Rust plans the build and supplies page data. | P0.4 |
| Q2 | How is rich text stored inside a block? | Our own small versioned model (text runs with marks), converted at the Tiptap boundary, so an editor upgrade cannot change the file format | P0.5 |
| Q3 | How do we get matching floats on native and WASM? | Use the pure-Rust `libm` crate on both, never `f64::sin` and friends in simulation code; still state tolerances | P0.3 |
| Q4 | Tauri 2 or 3? | 2, as scoped. The registry listed 3.0.0-alpha.7 on 2026-12-27; do not build on an alpha. | P0.8 |
| Q5 | Which GitHub auth flow and permissions? | GitHub App plus small broker; verify against current docs first | P0.6 |
| Q6 | `gix` or `git2`? | Undecided. Compare push, auth and Android builds. | Phase 5 |
| Q7 | License | MIT proposed; needs owner confirmation and a dependency review | Before first public push |
