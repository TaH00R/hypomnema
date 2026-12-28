# HYPOMNEMA
## Standalone interactive educational authoring and publishing engine
**Product specification, architecture and release roadmap | Proposed v1.0 | 27 December 2026**

> Write the lesson, build the experiment, publish the website. No local development environment required.

HYPOMNEMA is the selected project name, inspired by the tradition of personal records and notebooks. This is the consolidated implementation scope for a standalone Rust-powered educational publishing ecosystem. Features and estimates are proposed, not implemented or measured. Name availability has not been checked.

## 1. Product vision

Build a free, open-source, cross-platform authoring studio for creating high-quality educational notes, interactive textbooks, courses, documentation and technical tutorials. The author opens the web studio or an installed desktop/mobile app, creates a workspace, writes content, builds interactive material visually, previews it, and publishes it to a GitHub repository and a static website. They should not need to install Python, Node.js, Git, an IDE, a desktop application, a browser extension, or a local server.

The tool must be useful independently of the future machine learning handbook. It must not encode machine learning as the only curriculum type or require any future course repository to operate. The ML handbook will be a demanding first customer of the released engine, not the engine's implementation.

### Intended users

- Students writing personal notes, revision guides and lab records.
- Teachers preparing lessons, exercises, quizzes and experiments.
- Technical writers making mathematical or programming tutorials.
- Open-source teams creating interactive documentation.
- Independent educators building complete courses.
- Small author teams collaborating through GitHub.

### Product commitments

1. Zero-install web access remains a first-class option. Desktop and mobile apps are optional native-distributed clients, not prerequisites.
2. Local-first authoring: editing and previewing work without an account; browser storage keeps drafts.
3. Authorship is intentional: the product is an editor, not an automatic AI course generator.
4. Portable source: published content remains readable and editable without a proprietary service.
5. Static publishing: public readers need no account, authoring backend or API key.
6. No-code by default: rich text, equations, common simulations, diagrams and site layout are configured visually.
7. Code is optional: advanced authors can include actual code lessons or extend the engine once, rather than have to code every page.
8. Accessibility and performance are product requirements, not optional redesign work.
9. Open-source and self-hostable; no compulsory paid service.
10. Explicit publishing permissions: publishing never happens as a side effect of editing.

### What “without downloads” means

The hosted studio is usable immediately in the browser. Optional desktop and mobile apps require ordinary installation, but not developer tools. All essential authoring and publication flows remain available via the browser. Runtime assets can be fetched and cached normally; large optional runtimes or datasets must load only when needed. Offline editing is available after the application and required assets have been cached. Exporting a project as a file is an optional portability feature, never a prerequisite for publishing or recovery through GitHub. A maintainer may still need a development environment to contribute to the engine itself. Private local drafts are not automatically synchronized across devices. Authorized GitHub sync or deliberate portable import provides cross-device continuity.

## 2. The complete author workflow

1. Open the hosted studio or launch the desktop/mobile client.
2. Create a workspace from a blank project or a template (notes, technical documentation, textbook, course, lab guide).
3. Configure title, description, typography, theme, site navigation, author information and publication destination.
4. Organize volumes, modules, chapters, pages and optional nested sections.
5. Write in a distraction-free rich-text editor.
6. Insert visual equations, code samples, plots, tables, callouts, diagrams, quizzes or experiments from the block menu.
7. Configure a simulation from a template or compose one visually from supported nodes.
8. Add exercises, guided projects, references and reusable definitions.
9. Preview exactly how the page renders on a desktop, phone or tablet.
10. Validate the page and the entire workspace; resolve broken links, missing assets, invalid formulas and simulation errors.
11. Optionally connect GitHub and select or create an authorized repository.
12. Review the changed files and target branch; commit directly to an allowed branch or create a pull request.
13. Publish a static reader site using a configured GitHub Pages workflow, or export a static site for another host.
14. Return later, open the same workspace from local storage or import its GitHub repository and continue editing.

The experience should be closer to using a document editor than maintaining a web application.

## 3. Product surfaces

### 3.0 Platform editions

| Edition | Platforms | Primary purpose |
| --- | --- | --- |
| Studio desktop | Windows, Linux, macOS | Full-power authoring, local filesystem, native Git, large workspaces and simulation composition |
| Web studio | Supported desktop/mobile browsers | Zero-install authoring, local drafts, visual blocks, simulations and GitHub publishing |
| Mobile studio | Android and iOS | Notes, review, editing, formulas, existing experiment configuration, repository sync and publishing |
| Reader | Web, desktop and mobile | Interactive courses, notes, annotations, progress and optional offline study |
| CLI | Desktop/CI environments | Optional validation, static generation, import/export and automation; not required by authors |

Use the same source schema, content renderer and educational block definitions across editions. Desktop and web aim for full authoring parity. Mobile is touch-first, with complete common page authoring and a usable touch inspector for existing simulations; large graph composition and bulk operations may be desktop/web optimized. Mobile readers can execute supported simulations, edit notes, take quizzes and follow project guides. Make platform-specific limitations visible, never silently discard unsupported content.

**Native desktop:** local folder workspaces, file watching, safe save/recovery, authorized Git operations, recent folders, keyboard shortcuts, split preview, multiple windows where feasible, and offline authoring. Native installation must not require a separate Python/Node/Git toolchain for normal features. Optional trusted local Python interpreter integration is explicitly configured, not bundled as a mandatory dependency.

**Mobile / tablet:** responsive author mode with block insert sheet, equation palette, chapter tree drawer, touch-friendly controls, optional external keyboard support, touch/pen annotations on a separate non-destructive layer, image capture/import under explicit permissions, landscape split view on tablets, offline course caching and per-course storage controls. Test Android phones and tablets (including a representative Xiaomi Pad 6 class device) and iPhone/iPad. Use operating-system document pickers and share sheets rather than assuming unrestricted filesystem access.

**Reader study features:** personal highlights, bookmarks, notes, chapter progress, optional flashcard spaced-repetition scheduling, self-check quizzes and offline courses. Store personal study data separately from author source. Version annotation anchors and detect stale references on course updates; never publish personal notes accidentally. Import a compatible static course or its public manifest with explicit origin checks; no mandatory online course catalog.

**Distribution:** signed/reproducible packages as applicable, document supported OS/architecture versions; Android release APK or store bundle and iOS signed distribution through permitted channels. iOS signing, Apple tooling, hardware and account requirements must be planned early; release is not considered verified on a platform until tested there. An account and network are required for GitHub remote publishing but not local authoring. A separate mobile UI should not fork the engine or content format.


### 3.1 Workspace dashboard

- Recent workspaces with search, sorting, rename, duplicate, archive and delete with confirmation.
- New workspace and starter template gallery.
- Open existing HYPOMNEMA source from an authorized GitHub repository or optional project import.
- Clear local-draft, connected, changed, conflict and published states.
- Storage usage, backup status, last successful checkpoint and last publication.
- No mandatory onboarding, account creation or analytics consent before local editing.
- Per-workspace settings; never mix assets or drafts from different projects.

### 3.2 Authoring studio

Desktop layout: collapsible left page tree, central document canvas, optional right block inspector, top toolbar for navigation, undo/redo, preview, validation and publish. Mobile/tablet layout uses drawers and a focused editor; comfortable reading and basic editing on touch devices.

- Block-based editing with slash commands, keyboard shortcuts, insert menu, duplicate, drag/reorder, cut/copy/paste and non-drag keyboard alternatives.
- Rich text: headings, paragraphs, emphasis, inline code, links, lists, quotes, task lists and footnotes.
- Multi-block selection, undo/redo, local autosave, document search and replace, outline navigation.
- Block inspector exposes only valid parameters; errors point directly to affected blocks.
- Paste Markdown and convert supported elements to native blocks; preserve unsupported input or flag it before conversion.
- Stable anchor links and block IDs independent of ordering or page renaming.
- Accessible focus handling, labels, selection states and shortcuts discoverability.
- Source view for Markdown and supported structured fields, optional for everyday authors.
- Draft/ready/reviewed/published states and lightweight editorial notes.
- Reusable page templates and block presets.
- Asset library with drag/paste/import, previews, usage locations, captions, alt text and attribution.

### 3.3 Reader and preview

- Shared rendering logic between editor preview and exported website.
- Responsive content, sidebar, breadcrumbs, previous/next links and per-page table of contents.
- Full-text local search across pages including headings, formulas' accessible descriptions and project titles.
- Syntax-highlighted code with copy button, math, diagrams, charts and interactive components.
- Dark/light/system themes, adjustable reading width, keyboard navigation and reduced motion.
- Optional local reading progress, chapter checklists, bookmarks and quiz results without login.
- Print-friendly pages, visible equation numbers, accessible tables and sensible pagination.
- Static HTML for substantive lesson text; interactive islands enhance it instead of replacing it.
- No dependency on the authoring studio being online.
- Optional offline reader caching; clear cache controls and update behavior.

### 3.4 Site settings / visual builder

Configure a safe, curated layout system rather than a fully arbitrary website designer:

- Site identity, logo, favicon, descriptions, social links, language, author profiles.
- Presets: personal notebook, course portal, textbook, documentation, lab handbook.
- Layouts: landing page, reading page, module index, project gallery, glossary, references.
- Theme tokens: palette, type, spacing, radius, content width and code theme.
- Configurable home sections, featured lessons, course cards, navigation and footer.
- Drag-and-drop ordering of supported sections; editable labels and links.
- CSS variables generated from validated choices; no arbitrary CSS injection in v1.
- SEO metadata, canonical/base path settings, sitemap, robots instructions and share previews.
- Public/private content selection, with explicit preview of which source and assets will be published. Private notes are excluded from public export by default.

## 4. Content system

Each block must define a stable type, versioned data schema, editor controls, render component, validation, accessible fallback, serialization, migration behavior and test fixtures. New block types register through a central registry shared by the editor and reader.

| Block family | Required blocks and behavior |
| --- | --- |
| Writing | Paragraph, headings, quote, lists, checklist, divider, collapsible details, tabs, callout, definition |
| Mathematical | Inline/display equations, aligned derivations, numbered equations, matrices, vectors, piecewise functions |
| Visual | Image, gallery, captioned figure, annotations, comparison panel, SVG import with sanitization |
| Data | Editable table, dataset preview, CSV import, chart, statistics summary |
| Programming | Code listing, executable example (supported languages), expected output, pseudocode, file tree, command |
| Interactive | Simulation, parameter controls, function plot, diagram, timeline, step-through demonstration |
| Learning | Quiz, flashcards, exercise, guided project, learning objective, prerequisite, assessment, rubric |
| References | Citations, bibliography, cross-references, glossary terms, external links |
| Layout | Columns, cards, tabs, accordions; responsive constraints and accessible reading order |

Every block should be visually editable without touching source. Code listings are content authored by the user; this does not mean the user must program the editor to add them. Unknown/newer schema blocks must survive round trips as opaque data with a clear warning, not be discarded.

### 4.1 Mathematics editor

- Visual equation palette and keyboard editing, optional direct LaTeX input.
- Fractions, powers, roots, sums, integrals, derivatives, limits, relations, Greek symbols, matrices and cases.
- Inline and display math; numbered and cross-referenced equations.
- Editable matrix dimensions, cells and row/column operations for demonstrations.
- Multi-line derivations with explanatory text between steps.
- Saved expressions, custom symbols and local glossary of notation.
- Live validation; preserve invalid input while showing clear feedback.
- Screen-reader compatible output where supported, with optional author-written accessible descriptions.
- No requirement to learn LaTeX for basic authoring; complex notation may benefit from it.

### 4.2 Diagrams and data visualization

- Visual canvas for flowcharts, neural-network diagrams, state machines, trees and directed graphs.
- Nodes, edges, labels, groups, shapes, arrows, automatic layout, alignment and zoom.
- Keyboard-accessible inspector and text alternative for graph content.
- Line, scatter, bar, histogram, heatmap, box plot and area plots; simple 3D surfaces/point clouds.
- Visual selection of data fields, axes, legends, units, colors, domains and annotations.
- Dataset editor supporting manual entry and CSV/JSON import; type and missing-value validation.
- Static snapshot plus interactive rendering when useful.
- Chart data and diagram node positions remain editable and portable.

### 4.3 Code and notebook-style blocks

- Syntax highlighting for common programming languages, filenames, line numbers, copy, code diffs and collapsible outputs.
- Browser-executed Python (supported packages only) and JavaScript examples in isolated runtimes.
- All code examples are editable; only designated executable cells can run.
- Fresh execution environment/reset; capture stdout, errors, supported plots and rich safe outputs.
- Explicit execution; no arbitrary author-supplied code runs on opening a public page.
- Per-run CPU/time and output limits, cancellation, resource cleanup, disabled network by default for untrusted snippets, and isolation from editor credentials/storage. Use sandboxed origins/frames or workers with a constrained runtime; a worker alone is not a security boundary.
- Optional predefined packages, lazy loading and visible dependency progress; do not promise all Python packages, GPU kernels or arbitrary OS commands in a browser.
- Executable examples are an enhancement; static code and expected output always remain readable.
- Notebook export/import for supported text and code cells is a useful interchange feature; unsupported metadata is reported, not silently lost.

### 4.4 Projects, exercises and quizzes

- A project builder automatically creates a navigable guide with title, difficulty, estimated effort, learning objectives, prerequisites, tools, data, architecture, setup, steps, implementation, testing, evaluation, reference solution and extensions.
- Project difficulty is configurable, with beginner/intermediate/advanced presets.
- Starter and solution files can be linked or stored explicitly as versioned assets; solutions are collapsible, not treated as secret.
- Math and numerical questions, single/multiple choice, true/false, matching, flashcards, code exercises and written prompts.
- Answer explanations, hints, scores, configurable tolerance for numeric answers and local completion state.
- Deterministic pure validators for simple code exercises, with sandboxed tests and limits.
- Public static assessments are self-checking practice, not secure examinations; answers and hidden-in-UI solutions may be inspectable in source.

## 5. No-code simulation engine (core differentiator)

The engine must enable ordinary authors to construct and customize meaningful educational experiments without writing JS or Python. Do not market arbitrary unsupported algorithms as no-code. A finite, documented node system plus reusable templates is the practical contract.

### 5.1 Three authoring levels

1. **Template:** choose a proven simulation and expose parameters (fastest).
2. **Visual composition:** connect typed nodes in a graph; define parameters, operations, execution, output and explanation (no general-purpose code).
3. **Developer extension:** add a new vetted engine node or template to the open-source engine, with schemas, tests and documentation. Ordinary authoring remains no-code.

### 5.2 Visual composer

- Node palette, searchable templates, typed input/output ports, connection validation and graph minimap.
- Parameter nodes: numbers, booleans, lists, categorical choices, sliders, checkboxes, buttons and seed controls.
- Data nodes: literals, tables, supported file datasets, generated points, seeded random samples.
- Math nodes: arithmetic, comparisons, trigonometry, logarithms, vector/matrix operations, reductions, function evaluation and numerical derivatives.
- ML nodes: supported fit/predict operations, losses and metrics, distance, activation functions, convolution and simple optimizers.
- Control: conditional selection, bounded loops/iteration, explicit state, step/reset/play/pause and bounded speed control.
- Visualization: line/scatter/histogram/heatmap, table, numeric readout, vector/arrows, 2D canvas scene and simple 3D plot.
- Layout of reader-facing controls and outputs, separate from the internal graph.
- Expressions use a parsed, whitelisted DSL with type/domain checks; never raw eval or unrestricted script injection.
- Graph execution is deterministic for supplied inputs/seeds. Cycles are rejected except explicit bounded state/iteration nodes.
- Execution budget, memory/data limits, cancellation and intelligible graph errors.
- Save, duplicate, version and share parameter presets and simulation graphs.
- Snapshot output plus clear explanatory text to provide a usable fallback without WebGL/JS or on low-end hardware.

### 5.3 Minimum v1 template catalog (24 working experiments)

| Subject | Templates |
| --- | --- |
| Mathematics | Function explorer; vector addition/projection; matrix transformation; derivative/tangent; Taylor approximation; numerical integration |
| Probability/statistics | Distribution explorer; sampling and central limit theorem; conditional probability; Monte Carlo estimation |
| Optimization | Gradient descent on a scalar loss; 2D loss surface with optimizer trajectory |
| Classical ML | Linear regression; logistic decision boundary; KNN; actual iterative K-means; decision tree split; PCA projection |
| Deep learning | Activation explorer; forward pass; convolution kernel; simple attention weights |
| Algorithms/science | Sorting stepper; projectile motion under a simplified physics model |

Each template needs configurable input ranges, accessible control labels, reset, deterministic seed when relevant, units, explanatory output, mathematical assumptions, correctness fixtures and a documented CPU-friendly size limit. A 3D viewer is not mandatory for every experiment; basic 2D output should be available wherever feasible.

Additional specialized simulations (reinforcement learning, diffusion, signal processing, graph algorithms, circuits, chemistry) belong in later template packs unless needed to validate the generic engine. The ML course can contribute them without changing the source format.

### 5.4 Example no-code simulation: gradient descent

- Create two numeric inputs: learning rate and initial parameter.
- Choose a supported expression for loss, e.g. w^2.
- Connect a derivative node or specify the update via arithmetic nodes.
- Connect an explicit bounded iteration node and collect parameter/loss history.
- Connect loss history to a line plot and parameter points to a loss curve.
- Add run, reset and step controls; label learning rate and iteration count.
- Preview stable, oscillating and divergent settings.
- Save as a reusable block; publish into any lesson.

Acceptance: a non-programmer can produce this example using only exposed controls and nodes, and the reader can reproduce the trajectory.

## 6. Local-first workspaces and portability

### 6.1 Persistence

- Browser: IndexedDB stores project manifests, documents, assets, revisions and pending changes. Native: project directories or sandboxed app storage, with SQLite for local indexes, revisions and pending changes. Portable source files are authoritative for exports; platform-local databases are not repository formats. Desktop file changes need watcher/reconciliation and atomic writes; mobile file access uses platform document APIs.
- Transactional saves, debounced autosave, crash/reload recovery, storage quota handling and clear backup warnings.
- Versioned document schema, explicit migrations and pre-migration snapshots.
- Revision checkpointing, restore and deletion confirmation.
- Service worker caches application shell and appropriate runtime assets; do not cache auth responses or private repository content in shared public caches.
- Offline editing, preview and validation work for cached assets. Remote GitHub operations require connectivity.
- Browser storage can be evicted or cleared, and mobile OS caches can be purged; explain this, offer GitHub synchronization and portable backup. Do not promise permanent browser-only storage. Persist durable native drafts in app data, not temporary cache. Offline course downloads are optional. All acquired content and cached runtime sizes must be visible and removable.
- Never require login merely to create a note.

### 6.2 Portable source tree

This is the default layout. When connecting an existing repository or folder, the app detects its structure, suggests where content belongs and lets the author confirm or change it. The chosen layout is saved in the project config, new items are placed automatically, and existing files are never moved or converted without approval.

```text
my-education-project/
├── hypomnema.config.json
├── content/
│   ├── index.page.json
│   └── linear-algebra/
│       ├── _module.json
│       ├── vectors.page.json
│       └── matrices.page.json
├── simulations/
│   └── gradient-descent.sim.json
├── assets/
├── projects/
├── references.json
├── README.md
└── .github/workflows/publish.yml
```

Canonical source is versioned structured JSON at page/simulation/module granularity, with stable identifiers and deterministic formatting. Rich-text content can be exported to Markdown/MDX for human-readable interchange; interactive components preserve structured definitions. A plain Markdown export cannot provide every interactive feature and must report those limitations. Generated output is isolated from editable source. Avoid duplicate independent canonical representations.

### 6.3 Example portable block

```json
{
  "id": "b_001",
  "type": "equation",
  "version": 1,
  "data": {
    "latex": "\\hat{y} = wx + b",
    "display": true,
    "label": "linear-model"
  }
}
```

Page manifests record title, stable ID, slug, ordered blocks, prerequisites, visibility, status and metadata. Content references use stable IDs where possible, and explicit paths for assets. A project validator enforces path safety, schema versions, duplicate IDs, link validity, asset references and simulation constraints.

## 7. GitHub integration and publication

### 7.1 Required cross-platform workflow

- Connect via a reviewed GitHub authorization flow with a narrowly scoped GitHub App installation on selected repositories (design target; verify exact current API/auth requirements before implementation).
- No separate Git installation, terminal, token copy/paste or mandatory ZIP download. Desktop can use a Rust Git adapter; browser/mobile may use repository APIs. Each adapter must honor the same commit/conflict/authorization semantics.
- Connect to an existing authorized repository or offer creation through a supported, consented flow. If app installation permissions prevent repository creation, guide the author to create an empty repository on GitHub and reconnect.
- Import HYPOMNEMA source, select source branch, fetch latest revision and detect remote changes.
- Show changed files, meaningful block/page diffs, target repository, branch and commit preview.
- Commit source and assets as a coherent Git commit using supported APIs. Never overwrite unrelated repository files, force-push or silently bypass branch protection.
- Support branch creation, pull requests, protected-branch errors, and direct commits only when permitted.
- Use optimistic concurrency against known base commit; on a changed branch, fetch and reconcile or stop with conflict resolution. Do not lose either author's edits.
- Track local working state separately from pending and confirmed remote writes.
- Install/update the publishing workflow only after showing the proposed repository changes and obtaining the relevant permission.
- Expose build status and live reader URL; do not claim publication until deployment succeeds.

### 7.2 Auth boundary

The web editor may be static-hosted. Native apps use platform-secure credential storage for approved short-lived sessions and system-browser authorization; no long-lived private keys in any client. A small optional server-side GitHub integration service handles sensitive authentication and authorized GitHub operations when needed. Its exact endpoints and token exchange are implementation details to verify against current official GitHub documentation.

- The service holds app private keys and server credentials, never shipped in the browser or source repository.
- Short-lived scoped credentials; session invalidation and revocation; secure same-site cookies or equivalent reviewed session mechanism.
- Verify authorization on every operation; validate repository/branch/path and constrain request sizes. Protect against CSRF, replay, SSRF and open redirects.
- Do not log lesson content, credentials or private repository payloads unnecessarily.
- No permanent cloud content database is necessary; GitHub is the remote source of truth.
- GitHub App installation is explicitly authorized; private repositories and org restrictions may require approval.
- Self-hostable integration service with documented configuration and secrets. Never rely on a public shared secret.
- If disconnected, authoring and preview continue normally; publishing waits for reconnect. Handle expired auth, rate limits, branch protection and network failures visibly.

The no-account/no-backend guarantee applies to local editing and public reading, not an authenticated write to GitHub. The hosted integration may have costs and quotas; self-hosting and manual portable export remain options.

### 7.3 Two-person and cross-device collaboration

Use independent page ownership and branches, not full realtime collaborative editing in v1.

- Each author opens/imports the same repository in their browser.
- Author A owns assigned pages or blocks; Author B owns the others.
- Changes are committed to their branches and reviewed through pull requests.
- Page-level diffs make contributions clear; three-way merge for nonoverlapping stable blocks.
- Same-block conflicts require explicit local/remote/manual selection, with backup of both versions.
- Optional simple chapter assignee/status in manifests.
- Remote synchronization is explicit and never silently discards drafts. When the same person edits on multiple devices, each client retains its own working copy and reconciles against the last known remote base. Sync indicators distinguish local save, remote commit and published deployment.
- No hosted CRDT, presence or team account management required for a complete v1.

### 7.4 Static site generation

- A shared renderer and deterministic build package convert validated source into static HTML, CSS, JS, assets, navigation, search index and metadata.
- Local browser preview uses the same renderer; optional browser-generated static bundle for portability.
- A pinned GitHub Actions build runs against the source repository, installs the versioned generator, validates and builds then deploys to configured GitHub Pages.
- Build supports root domains, repository subpaths, custom domains and relative asset URLs.
- Publication pipeline uses least privilege, pinned/verified dependencies and no untrusted secrets in PR builds.
- Failed validation/build leaves the previous deployed site intact where the host supports that workflow.
- Content updates do not require touching application source; generated sites remain independently hostable.
- Public reader pages have no GitHub tokens, authoring controls or private draft assets.
- Export dry run lists exact public files. Repository visibility and public site visibility are separate decisions: warn that pushing private notes to a public source repository exposes them even if the site excludes them.

## 8. Rust-first technology and system architecture

Use a shared Rust core compiled natively for desktop/mobile and to WebAssembly for the browser. Do not assume filesystem, networking, native threading or process execution APIs work on WASM. Keep portable computation pure and deterministic; route host-specific I/O through explicit adapters. Prove Tauri mobile, WASM build, authentication and renderer compatibility before locking dependencies.

| Layer | Preferred choice (subject to Phase 0 validation) |
| --- | --- |
| Desktop/mobile shell | Tauri 2 + Rust, with small native platform bridges where necessary |
| Shared frontend | React + TypeScript + Vite; responsive touch/keyboard layouts |
| Rich text | Tiptap / ProseMirror |
| Mathematics | MathLive visual editor, KaTeX rendering, Rust numerical engine |
| Diagrams and simulation composer | React Flow, with keyboard/touch inspector |
| Charts | Focused D3/Plotly components, lazy-loaded 3D |
| Code editing | CodeMirror 6, lazy loaded |
| Schema | Rust Serde + JSON Schema, generated/checked TypeScript bindings |
| Simulation runtime | Rust typed graph evaluator, native/WASM parity; workers for costly computation |
| Native persistence | Portable filesystem source + SQLite local index; secure platform credential store |
| Web persistence | IndexedDB via typed adapter; offline service worker |
| Code execution | Constrained browser Python (e.g. Pyodide) and JS; optional explicitly trusted desktop execution adapter |
| Reader renderer | Shared TS rendering components and static rendering path (validate parity) |
| Site generator | Rust build orchestration, deterministic static export, reusable reader bundle |
| Native Git | Evaluate gix or git2-rs; no requirement for system Git |
| Browser/mobile Git | Authorized API adapter; same portable source and conflict model |
| Auth broker | Small Rust service (e.g. Axum) for GitHub authorization and scoped calls; no required content database |
| Tests | cargo test, WASM and native golden tests, Vitest, Playwright, mobile integration/smoke tests |
| Build/release | Cargo + pnpm workspaces, platform CI runners, static hosting, signed native artifacts as applicable |

### 8.1 Core crate boundaries

- Schema: stable IDs, serde structures, validation, format migration and canonical serialization.
- Document: page tree, edit transactions, block ordering, structural diff/merge, links and dependency resolution.
- Math: validated expression evaluation, vector/matrix ops, numerical primitives and testable reference functions.
- Simulation: typed ports, bounded graph execution, deterministic seed, state/step scheduler, limits and output data.
- Assets: path rules, MIME and size validation, hashes, references and safe export.
- Generator: content graph to static page model, navigation, search manifest, reader asset bundling and deterministic build output.
- Sync: change sets, base revision, remote operations contract, merge and conflict reporting.
- Export: portable archive and Markdown, print/PDF via supported rendering path, optional EPUB only following format prototype.
- Bindings: WASM bindings for browser, Tauri commands for native; consistent contracts and error types, bounded messages.

Avoid double-canonical state: UI-only cursor/selection state is TypeScript; validated document and experiment schemas are Rust shared models. Use asynchronous requests, batch UI edits as appropriate, and avoid heavy serialization on each keystroke. Rust core does not make an interactive graph a security sandbox by itself; enforce explicit resource limits.

### 8.2 Architecture

```text
 Web Studio           Desktop Studio          Mobile Studio
 React + TS           React + Tauri           React + Tauri
    |                       |                       |
 WASM bridge           Tauri commands          Tauri commands
    |_______________________|_______________________|
                            |
                      HYPOMNEMA Rust Core
        schema | document | math | simulation | generation
                            |
                  platform capability adapters
        IndexedDB / native workspace / scoped GitHub operations
                            |
              user-owned source repository (optional)
                            |
               version-pinned CI generator workflow
                            |
                independently hosted static reader
```

Native and web preview share rendering contracts and block behavior; include golden output fixtures so builds do not drift. Rust owns generation orchestration and validation, while a shared static rendering stage can use TypeScript if necessary to preserve renderer parity. Prototype and document this boundary rather than implement separate hand-maintained page renderers. Reader must not require a Rust server, API key or editor installation.

### 8.3 Engine repository layout

```text
hypomnema/
├── Cargo.toml
├── pnpm-workspace.yaml
├── apps/
│   ├── studio-web/
│   ├── studio-native/          # shared Tauri desktop/mobile shell
│   ├── reader/
│   └── showcase/
├── crates/
│   ├── schema/
│   ├── document/
│   ├── math/
│   ├── simulation/
│   ├── assets/
│   ├── generator/
│   ├── sync/
│   ├── storage/
│   ├── export/
│   ├── wasm/
│   └── cli/
├── packages/
│   ├── editor/
│   ├── ui/
│   ├── block-registry/
│   ├── renderer/
│   ├── math-editor/
│   ├── diagram-editor/
│   ├── simulation-composer/
│   ├── simulation-templates/
│   ├── sandbox/
│   ├── assessments/
│   ├── projects/
│   ├── theme-system/
│   └── platform-adapters/
├── services/
│   └── github-auth/
├── examples/
│   ├── personal-notes/
│   ├── interactive-textbook/
│   └── programming-course/
├── docs/
├── tests/
│   ├── e2e/
│   ├── fixtures/
│   ├── parity/
│   └── security/
├── .github/workflows/
├── README.md
├── CONTRIBUTING.md
├── SECURITY.md
└── LICENSE
```

The ML handbook lives in a separate content repository. New trusted block/node types are integrated via versioned registries and reviewed releases; v1 does not execute arbitrary third-party plugins from repositories. CLI is optional for advanced users and CI.

## 9. Nonfunctional and safety requirements

- **Native security:** narrowly scoped Tauri capabilities and command validation; remote reader content must never obtain privileged native IPC. Do not expose native process, filesystem or network commands to untrusted simulation/code blocks. Use system-browser auth, verified callbacks, OS credential storage, least privilege and explicit user consent. Restrict authorized folder access and validate symlinks/path traversal. No silent remote code execution or enabling debug privileges in releases.
- **Security:** sanitize HTML, SVG, embeds, Markdown and filenames; disallow executable raw HTML by default; strict content security policy, path traversal prevention, dependency audits and threat model for execution, auth and imports. Untrusted authored JavaScript/Python cannot read author credentials or local workspace data. Do not expose secrets in logs or generated sites.
- **Privacy:** no third-party tracking by default; opt-in analytics only if introduced later. Authors explicitly select local/private/public content. Document what gets transmitted to GitHub or a broker.
- **Accessibility:** target WCAG 2.2 AA; test keyboard and touch workflows, focus, contrast, accessible math, reduced motion, chart alternatives, screen-reader smoke tests, semantic reading order. Do not claim certification without an audit.
- **Performance targets:** test on ordinary laptops and tablets; first usable editor in <=3 s under a documented warm/fast-network profile and <=8 s cold on a documented mid-tier profile; common edit-to-preview updates under 150 ms p95 for a 100-block page; lightweight reader pages with a <=200 KB compressed initial JS budget excluding explicitly loaded heavy experiments. Report actual measured results, not aspirational numbers presented as achieved.
- **Scalability:** stress-test a workspace with 200 chapters, 2,000 pages, 10,000 blocks and 100 MB of assets within supported browser quota; incremental rendering and lazy indexing; benchmark and publish limits rather than promise unlimited storage.
- **Reliability:** crash-safe saves, backup/restore, migrations, reproducible generation, no silent data loss on conflict, deterministic simulation seeds.
- **Compatibility:** documented support matrix for current Chromium, Firefox and Safari, desktop Windows/Linux/macOS and Android/iOS device classes. Test touch, stylus, OS WebView differences, mobile suspend/resume, keyboard and filesystem adapters. Feature-detect optional constructs and provide fallbacks.
- **Offline:** cached editor/readers, local editing and preview; explain missing optional assets and unavailable remote actions.
- **Internationalization:** Unicode content, language metadata, locale-safe numbers, text-direction readiness; English interface first.
- **Licensing:** proposed permissive MIT engine license, pending dependency and naming review; authors choose content licenses and dataset attribution. Do not bundle unauthorized third-party educational material.

## 10. Scope boundaries and priorities

### Mandatory for v1.0 standalone release

- Optional native desktop/mobile editions plus zero-install browser workspace management and persistent local authoring. Desktop targets Windows/Linux/macOS; mobile targets Android/iOS common authoring and reader flows.
- Structured page tree, rich content editing, reusable blocks and templates.
- Visual equation, chart and diagram builders.
- Code blocks and limited isolated browser execution.
- 24 verified simulation templates plus usable no-code graph composition.
- Guided projects, quizzes, exercises and references; study notebooks, highlights, annotations, bookmarks and optional offline course reading.
- Shared preview/reader, theme/layout builder, static search and responsive reading.
- Portable source format, import/export, validation, migrations, backup and recovery.
- GitHub authorization, repo import/sync, branch/PR/commit workflow, conflict handling and publication.
- Static independent website, documentation and three example educational projects.
- Security, privacy, accessibility, native/WASM parity, tests and reproducible release process. Optional validation/build CLI; native distribution and truthful platform capability matrix.

### Deliberately excluded from v1.0

- Full realtime co-editing, paid LMS subscriptions, payment processing, grading dashboards, accredited certifications, secure exams, live classes/video hosting.
- Arbitrary no-code websites or unconstrained general-purpose visual programming.
- Arbitrary native executables, unrestricted Python packages, CUDA training or remote shell execution.
- Automatic AI-written courses or mandatory AI services.
- Cloud storage of all workspaces, enterprise SSO and complex organization roles.
- Third-party marketplace and arbitrary plugin execution; full desktop-level node graph editing on small phones, arbitrary OS shell execution from mobile/web, full handwriting recognition and live collaborative cursors.
- Fully custom video/3D authoring engine; basic educational 3D plots and scenes only.

These are deliberate scope limits, not unfinished v1 features.

## 11. Engineering roadmap and release gates

Planning range: 20–28 weeks for two developers working steadily, with additional time possible around college, simulation correctness, OS compatibility, distribution and native security. This is an estimate, not a fixed deadline. A complete standalone release precedes the ML handbook; interim previews are allowed but must not be treated as completion.

| Phase | Target | Deliverable and gate |
| --- | --- | --- |
| 0 | Weeks 1–2 | Validate Rust/WASM/Tauri desktop + Android/iOS prototypes, schema, shared renderer, GitHub auth, simulator proof and threat model; secure access to macOS/iOS testing early |
| 1 | Weeks 3–5 | Portable source schema, native/web adapters, workspace, tree, editor, autosave, migration, import/export; reload/crash parity |
| 2 | Weeks 6–8 | Math, charts, diagrams, code, assets, projects, assessment blocks, references; complete lesson authored visually |
| 3 | Weeks 9–12 | Rust numerical/graph runtime, composer, 24 templates, deterministic parity and bounded execution |
| 4 | Weeks 13–15 | Shared reader, theme builder, Rust generator, static search, print/export and CI artifacts; independent published-ready site |
| 5 | Weeks 16–18 | GitHub authentication, native/API adapters, cross-device sync, review, protected branches, merge/conflict recovery and publication |
| 6 | Weeks 19–23 | Android/iOS touch authoring, tablet layout, offline course/reader data, annotations, cross-device workflow, mobile lifecycle and distribution |
| 7 | Weeks 24–28 | Desktop/web/mobile acceptance matrix, accessibility/security/performance, showcase courses, documentation, release and stabilization |

Stages may overlap by agreed interfaces. Deliver browser+desktop vertical slice first; test mobile builds from phase 0 so platform incompatibilities don't arrive at the end. Android can have an early test distribution; iOS public distribution depends on signing/account approval and real validation. If unavailable, report it as incomplete rather than silently mark the platform shipped.

### Equal two-person workload plan

| Stream | Person A | Person B |
| --- | --- | --- |
| Foundations | Rust schema, serialization, validation, native/WASM bindings | Editor, workspace tree, platform-adaptive UI |
| Data and blocks | Persistence/merge, math, code runtime | Rich text, diagrams, projects, quizzes, assets |
| Simulation | Runtime, math/ML nodes, resource bounds and model tests | Node composer, accessible controls, visualization and template authoring |
| Publishing | Auth broker, Git adapters, sync/security | Shared reader, themes, build UI and publication status |
| Mobile | Native storage/lifecycle, credential bridges, distribution | Touch editor, tablet layouts, annotations and reader |
| Release | Reliability, security, benchmarks, parity tests | Accessibility, cross-platform user tests, examples and documentation |

Both agree contracts and review the other person's work, but do not independently rebuild the same features. Balance work by task effort each week, rotate ownership if needed, and jointly complete integration/acceptance. The later ML curriculum study is a separate shared learning plan.

## 12. Release acceptance tests (definition of done)

A release candidate is not complete because all screens exist. All required user journeys must work end to end.

- [ ] Install and launch supported desktop builds on Windows, Linux and macOS; operate on an actual local workspace without external developer tooling, reopen and recover drafts.
- [ ] Launch and test Android and iOS builds on supported real devices, create/edit a chapter, insert a formula, preview a lesson, use touch controls, sync/publish and resume after offline/suspend. Test tablet layout and input.
- [ ] Demonstrate desktop -> mobile -> web cross-device continuity using authorized source sync without losing pending changes.
- [ ] Verify shared Rust core outputs for canonical serialization, simulation trajectories and validation errors match across native and WASM fixtures within documented numerical tolerances.
- [ ] Verify mobile personal highlights and study notes are kept separate from public source; offline reader cache updates and clears safely.
- [ ] On a clean supported browser, create a personal notebook without account, download or setup; write notes; add a formula and table; reload and recover everything.
- [ ] Visually author a technical chapter with headings, equations, editable matrices, a chart, diagram, code example, quiz, references and a guided project.
- [ ] Create a custom gradient descent simulation with no code via node editor; verify known numerical trajectories, reset, pause and accessibility fallback.
- [ ] All 24 template experiments have runnable examples, tests, documented assumptions and limits.
- [ ] Code execution cannot access author secrets/workspaces; untrusted scripts do not run automatically; runtime timeouts and cancellation work.
- [ ] Export/import a source workspace and verify deterministic content equality, asset preservation and old-schema migration.
- [ ] Simulate quota exhaustion and offline restart; user gets actionable recovery instead of silent data loss.
- [ ] Connect authorized GitHub repository, preview commit, create branch/PR and merge through normal review.
- [ ] Two authors editing different pages preserve both changes; same-block edits present an explicit recoverable conflict.
- [ ] Publish a working GitHub Pages site from a clean repository; verify links/assets/search under repository subpath; update a lesson and publish again.
- [ ] Reader works without authoring service, GitHub auth or account; source content is accessible with inactive interactive components.
- [ ] Confirm preview/public render parity for all block types; ensure private draft exclusion and explicit repository visibility warning.
- [ ] Verify keyboard-first editing, mobile reader, reduced motion, contrast and accessible fallbacks.
- [ ] Verify no XSS, path traversal or credential leakage in tested import/publish/execution flows; security findings documented and critical issues resolved.
- [ ] Test scale/performance on documented devices; record actual metrics and limitations.
- [ ] Build source, tests and generated artifacts in CI; reproducible versioned releases, dependency/license review and troubleshooting docs.
- [ ] Publish three independent showcase projects created through the editor: personal notes, interactive mathematics textbook, programming tutorial/course.

## 13. First-user showcase and ML handbook handoff

Before the main ML work:

1. Build a small personal notebook showcasing revision/lecture notes.
2. Build a mathematical textbook with equations, matrix tools and multiple independently configurable simulations.
3. Build a programming tutorial with executable examples, exercises and a complete project guide.
4. Publish each to test repositories and verify reader sites; include at least one full zero-install publication and native/mobile sync and update flows.
5. Invite at least one person unfamiliar with the codebase to author/publish a lesson; observe friction and fix blocking issues.
6. Freeze the stable v1 source schema and publish author/user/developer documentation.
7. Start the ML handbook in its own repository only once these release gates pass.

The handbook template can configure 13 volumes, 180+ chapters and three difficulty-tier projects per chapter without special-casing the engine. The two authors study together, split content production and use the browser studio to publish. New simulation packs can be contributed as independent engine improvements, not copied into every course page.

## 14. Public release package

- Hosted browser editor link and desktop installer/package links for tested distributions.
- Android and iOS distribution links/builds as appropriate, signed and validated on supported devices; explicitly document any store or signing restrictions.
- Optional CLI for build and validation, versioned Rust/WASM core and source schema.
- Open-source repository and contribution instructions.
- Starter project templates and three working live examples.
- Author guide (no development setup), publishing guide (GitHub permissions and troubleshooting), keyboard/accessibility guide and data/backup guide.
- Developer guide: architecture, block and simulation-node extension, test runner, schema migrations, broker/self-host setup, security boundaries.
- Versioned generator distribution and compatibility matrix.
- Changelog, known limitations, verified performance report and release notes.
- Clear distinction between local-only mode, GitHub-connected mode and public reading mode.

## 15. Success criteria beyond feature count

Track whether an author can produce and publish a useful page in one sitting, build a math simulation without asking a developer, recover a draft, make a second publishing update, and export portable source. Measure first-page creation time, author-task success/error rates, reader accessibility, generation time, page load and data-loss incidents. Do not use vanity counts of blocks or simulations as substitutes for reliability.

## 16. Decision register

- Selected name: HYPOMNEMA; no trademark/domain/repository availability check performed.
- Rust-first core with Tauri desktop/mobile clients and a zero-install web edition. Desktop/mobile installation is optional; web remains fully useful without downloads.
- Local-first plus GitHub collaboration preferred over real-time hosted collaboration.
- A small authentication broker is accepted for secure connected publishing, subject to implementation and hosting choices; public reading stays static.
- No-code authoring uses a finite, extensible graph language; arbitrary unsupported experiments may require new engine extensions.
- Stack details, licensing, 24-template baseline, two-person allocation and 20–28-week range are proposed defaults rather than finalized commitments. Specific current platform and GitHub API behavior must be verified during Phase 0; no technical feasibility claims are based on completed prototypes.
- No external repository has been created, no account connected and no code implementation started by this specification.

**Final product goal:** one independently useful, free, open-source, cross-platform educational publishing ecosystem that removes repetitive web development from creating notes, interactive textbooks and courses, while keeping their authors in control of content and their repositories.
