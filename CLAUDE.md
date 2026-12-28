# HYPOMNEMA

Educational authoring and publishing engine. Read `PLAN.md` for the current phase and next task,
`docs/DECISIONS.md` before changing architecture, and the relevant section of `HYPOMNEMA_FULL_SCOPE.md`
before building a feature. Check commands are in `README.md`.

## Rules

- Core crates do no I/O and must build for `wasm32-unknown-unknown`.
- Never drop unknown blocks or fields; preserve them and warn.
- Write source files only through `to_canonical_json`.
- Do not enable behaviour that depends on `serde_json` key order.
- Simulation code: no `eval`, always bounded, seeded randomness only.
- Pages default to private. Nothing publishes as a side effect of editing.
- Keep machine-learning-course specifics out of the engine.
- Create a crate or package only when it has real code.
- Verify GitHub, Tauri and mobile platform behaviour against current official docs.
- Tick a `PLAN.md` task only after its check passes.
