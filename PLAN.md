# Hypomnema development plan

How we build what [HYPOMNEMA_FULL_SCOPE.md](HYPOMNEMA_FULL_SCOPE.md) specifies. The scope document
says *what*; this file says *in what order* and *what counts as done*. "§" refers to the scope document.
Decisions and unresolved questions live in [docs/DECISIONS.md](docs/DECISIONS.md).

**Current phase: 1.** Tick tasks here as they land. A task is done when its check passes, not when
its code exists.

## Approach

1. **Vertical slice first.** Before widening any feature, get one page through the whole pipeline:
   edit → save → reload → render → static site. Web and desktop first (§11).
2. **Retire risk before volume.** Phase 0 is throwaway-friendly prototypes that answer yes/no questions.
   Twenty-four templates and thirty block types are predictable work once those answers exist.
3. **The format is the product.** Source files outlive every UI decision, so schema changes are deliberate,
   versioned, and covered by fixtures from the first commit.
4. **Create crates and packages when they get real code.** §8.3 is the destination layout, not a
   set of empty folders to generate now.

## Main risks

| Risk | Why it matters | Settled by |
| --- | --- | --- |
| Reader and preview use one TypeScript renderer, but the generator is Rust and desktop must not need Node | Wrong choice means two renderers that drift (§8.2) | P0.4 |
| Native and WASM math differ in the last bits (`sin`, `exp` come from different libm builds) | Breaks trajectory parity (§12) | P0.3 |
| GitHub Pages cannot set response headers, so no COOP/COEP and therefore no `SharedArrayBuffer` | Constrains Python cancellation and CSP on public sites | P0.7 |
| GitHub token exchange cannot be done safely from a static page | Determines what the auth broker must do | P0.6 |
| Tiptap drops nodes it does not know | Violates "unknown blocks survive round trips" (§4) | P0.5 |
| iOS needs a Mac, an Apple account and real devices | Blocks a v1 platform; long lead time | P0.8 |

## Phase 0: Foundations and feasibility

Owners use the §11 split: **A** core/platform, **B** editor/reader. Swap as needed.

- [x] **P0.1 Schema seed** (A). `crates/schema`: page and block types, canonical JSON, validation,
      unknown data preserved. *Check:* `cargo test` passes and the crate builds for `wasm32-unknown-unknown`.
- [x] **P0.2 WASM bridge** (A). `crates/wasm` exposing parse/validate/canonicalize; generated TypeScript
      types. *Check:* the same fixtures give byte-identical output from native Rust and from a browser.
- [x] **P0.3 Simulation proof** (A). Minimal graph evaluator (parameter, expression, derivative, bounded
      iteration) running gradient descent on `w^2`. *Check:* trajectory matches the closed form
      `w_n = w_0(1 - 2·lr)^n` within a stated tolerance, and native and WASM agree; a cycle outside an
      iteration node is rejected; the step budget stops a runaway graph.
- [x] **P0.4 Shared renderer** (B). Render the P0.5 page in preview and to static HTML from one React
      component set, including KaTeX at build time. *Check:* equal normalized HTML from both paths, page
      readable with JS disabled, and a written answer to open question Q1 (now D9).
- [x] **P0.5 Editor proof** (B). `apps/studio-web` with Tiptap: paragraph, heading, equation, and an opaque
      block for unknown types; saves to IndexedDB. *Check:* edit, reload, get the same page; the
      `unknown-block` fixture survives an edit elsewhere on the page.
- [x] **P0.6 GitHub auth proof** (A). Read current official docs, then build the smallest broker that
      connects a GitHub App and commits one file to a test repository. *Check:* commit appears; a stale base
      commit is refused; no secret reaches the browser. Record endpoints and permissions in DECISIONS.
- [x] **P0.7 Execution sandbox proof** (B). Run JS and Pyodide in a sandboxed opaque-origin frame plus
      worker. *Check:* snippet cannot read studio storage or reach the network, and an infinite loop is
      killed by terminating the worker, all served from a plain static host.
- [x] **P0.8 Native shells** (A). Tauri app hosting the studio on Linux, then Android; Windows/macOS via CI.
      *Check:* the P0.5 page opens and saves on Linux and one Android device. Decide how macOS and iOS
      will be built and tested, or record them as not covered.
- [x] **P0.9 Threat model** (both). `docs/THREAT_MODEL.md` covering imports, rendering, execution, auth and
      native IPC. *Check:* every trust boundary names a control and the test that will cover it.

**Gate:** P0.2–P0.7 answered with running code; format and renderer boundary written down. If a
preferred technology fails its check, change it now.

**Order:** P0.2 and P0.5 start in parallel, then P0.4. P0.3, P0.6 and P0.7 are independent of each other.

## Phase 1: Workspace

- [x] **P1.1 Project format.** Config, modules, page tree, structural edits and project-wide validation in Rust.
      *Check:* every edit keeps unknown fields and files; bad paths, duplicate IDs and duplicate slugs are reported;
      native and browser agree.
- [x] **P1.2 Layout detection** (D7). *Check:* fixtures for an empty repo, an existing project, a code repo and a
      notes repo each give the expected suggestion.
- [x] **P1.3 Workspaces in the web studio.** Several workspaces, chapters, moving, renaming, deleting. *Check:* works
      by keyboard; pages saved by the Phase 0 editor appear in a workspace unchanged.
- [ ] **P1.4 Save to GitHub, basic** (moved up from Phase 5). Connect, pick a repository, confirm the layout, review
      the changed files, commit; open a workspace from a repository. *Check:* a stale branch is refused without
      losing local work; files outside the layout are never changed.
- [x] **P1.4a Formulas in sentences** (moved up from Phase 2). *Check:* they survive save, copy and paste, work by
      keyboard, and look the same in the editor, preview and saved page; long formulas show that they scroll.
- [x] **P1.9 Site with sections and themes** (moved up, with parts of Phase 4). Public pages become one linked
      static site with top and side menus, section pages, themes and section colours. *Check:* private pages are
      absent everywhere; works at a domain root and in a subfolder; accessible in every theme, light and dark.
- [ ] **P1.10 Publish** (basic part of Phase 5). Put the site on GitHub Pages after a review. *Check:* nothing is
      published without confirmation; a second publish updates the site; the source branch is not touched.
      *Code done; tick after a real publish from the studio.*
- [x] **P1.11 Lists, code, tables, quotes, boxes and links** (moved up from Phase 2; D20). *Check:* every kind is
      unchanged by an edit elsewhere, works by keyboard and is accessible.
- [x] **P1.12 Images** (D21). Files in the assets folder, saved to GitHub, backups and websites. *Check:* a picture
      comes back byte for byte from GitHub, a backup and the website, and private pages' pictures are not published.
- [x] **P1.13 Import a repository** (D22). Its notes become lessons with folders as chapters. *Check:* originals stay and
      unsupported parts are reported.
- [x] **P1.14 Simulations in lessons** (moved up from Phase 3; D23). Add one from a few templates, edit its formulas, and
      let readers move sliders, in the preview and on the website. *Check:* it is always bounded, runs no code from the
      lesson, works by keyboard, and shows its results without JavaScript too.
- [x] **P1.15 Videos** (D26). Links to YouTube and Vimeo, loaded only after a click, and attached MP4 or WebM files up
      to 10 MB. *Check:* the website asks nothing of a video site before the click and needs no script for it; an attached
      video holds no place; two large ones can be published at once.
- [x] **P1.16 Editing together** (D27). People who can change the repository write on one page and see each other's
      cursors. *Check:* two browsers write at once, also in one sentence and while offline, and end with the same file;
      undo takes back only one's own words; unknown blocks stay as they are; others are refused; runs against the real service.
- [ ] **P1.17 Online for free** (D28). The studio and the GitHub service at one Cloudflare address. *Check:* two people
      sign in there with real accounts, save, and edit one page together. (Works locally in Cloudflare's own runtime.)
- [ ] **P1.18 Apps** (D29). Desktop and Android with the features of the website, released on GitHub. *Check:* in the real
      app, sign in through the browser, open a repository, edit together, save a file, restart; installers for all systems.
- [x] **P1.5 Backup.** Export and import a whole project as a file. *Check:* export → import gives equal content.
- [ ] **P1.6 Revisions and recovery.** Checkpoints, restore, storage-full handling, migrations. *Check:* kill the app
      mid-edit and recover; a full disk gives a clear message and loses nothing; a v0 fixture migrates.
      *Done except the last point: page format 1 is the first one, so there is nothing to migrate from yet. The
      browser database of the first studio does migrate.*
- [ ] **P1.7 Real folders on desktop.** Atomic writes, outside changes noticed. *Check:* kill the app mid-save and
      the file is intact; an outside edit is never overwritten silently.
- [x] **P1.8 Markdown** (D22). Convert `.md` files to lessons, from a repository or this device. *Check:* originals stay and unsupported parts are reported.

## Phases 1–7

Task lists are written when a phase starts, using what the previous one taught us.

| Phase | Builds | Gate |
| --- | --- | --- |
| 1 Workspace | Project config, module and page tree, project-wide validation, storage adapters (IndexedDB, filesystem + SQLite), autosave, revisions, migrations, import/export | Kill the app mid-edit on web and desktop and recover; export → import gives equal content; v0 fixture migrates |
| 2 Blocks | Block registry, then math, tables, charts, diagrams, code, assets, quizzes, projects, references | A complete technical lesson authored without touching source; every block has a fallback, validation and fixtures |
| 3 Simulations | Typed graph runtime, expression DSL, composer, 24 templates (§5.3) | Non-programmer builds gradient descent from nodes; every template has correctness fixtures, stated assumptions and limits |
| 4 Reader and site | Full reader, themes and layouts, site generator, search, print | Exported site works at a domain root and a subpath, with no studio, and excludes private pages |
| 5 GitHub | Broker, repo import, diff/commit/PR, three-way merge, Pages workflow | Two authors edit different pages without loss; same-block edits show a recoverable conflict; site updates on second publish |
| 6 Mobile and study | Touch authoring, tablet layout, highlights, notes, offline courses | Real-device authoring survives suspend; personal notes never enter author source |
| 7 Release | Accessibility, security, performance and platform matrix; docs; three showcase projects | Every §12 item passes or is listed as a known limitation |

Repository layout detection (D7) is spread over these phases:

- Phase 1: configurable folders in the project config; layout detection as pure Rust (file list in, suggested
  layout out), used on local folders; basic Markdown conversion. *Check:* fixtures for an empty repo, an existing
  Hypomnema project, a code repo and a notes repo each give the expected suggestion, and no existing file changes.
- Phase 2: notebook conversion, once code blocks exist.
- Phase 5: the same detection on GitHub repositories, reviewed before the first commit.

Also in Phase 5: let people who host their own broker create the GitHub App from a manifest instead of filling in
GitHub's form by hand (check the current docs first).

Dependencies that allow overlap: Phase 3's runtime needs only the schema, so it can run beside Phase 2.
Phase 5's merge logic is pure Rust and can start once Phase 1 fixes the document model.

The scope document's estimate for two developers is 20–28 weeks. Re-check it at the Phase 0 gate; it was
written before any prototype existed.

## If scope has to give

§10 lists everything as mandatory for v1.0. If time runs short, release in this order and label earlier
releases as previews:

1. Web studio, core blocks, static export
2. GitHub publishing and desktop
3. Composer and all 24 templates
4. Android, then iOS

## Every change

- Tests cover the behaviour; new blocks and nodes come with fixtures.
- Schema changes update fixtures and, once v1 is frozen, include a migration.
- CI commands in the README pass locally.
- New user-facing UI works by keyboard and has accessible labels.
- Anything that changes an architectural choice is recorded in DECISIONS.

## Setup still needed

- [x] Install `webkit2gtk-4.1` on the Linux dev machine (needed for P0.8)
- [x] Initialise Git and create the GitHub repository
- [ ] Choose and add a license (MIT proposed in §9)
- [ ] Check availability of the Hypomnema name before publishing packages
- [ ] Decide on macOS/iOS hardware and Apple developer account
