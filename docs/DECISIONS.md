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
through the editor would create false diffs. Larger whole floats use the digits JavaScript prints
(`1e16` → `10000000000000000`) while they fit in 64 bits. (Amended 2026-12-29; the rewrite used to stop at 2^53.)
Integers above 2^53 written by other tools are exact in Rust but not in JavaScript, so the UI must carry
unknown blocks as JSON text, not parsed objects.

### D3. Unknown data is preserved (2026-12-27)
Unknown block types, newer block versions and unknown fields are kept and reported as warnings.
Unknown `visibility` and `status` values are kept too, and unknown visibility counts as private.
A page whose `schemaVersion` is newer than the engine is an error: it can be kept, but not safely edited.

### D4. IDs are opaque and random (2026-12-27)
IDs match `[A-Za-z0-9_-]{1,64}`. New IDs must be generated randomly, not counted: two authors on separate
branches would both create `b_002`, which breaks block-level merging. IDs like `b_001` remain valid input.

### D5. Pages are private unless marked public (2026-12-27)
A missing `visibility` means `private`, so a mistake hides a page instead of publishing it.

### D6. The core does no I/O (2026-12-27)
Core crates take and return data. Filesystem, network, clock and randomness come through adapters, which
keeps the same code usable in WASM and in tests.

### D7. Workspaces adapt to the repository (2026-12-29)
The source tree in scope §6.2 is the default layout, not a requirement. On connecting a repository or folder,
the engine takes its file list and suggests where lessons, simulations and assets go; the author confirms or
changes it, and the choice is stored in `hypomnema.config.json` so every author and device shares it.
- Detection is deterministic rules over paths and file types, in a core crate with no I/O. No AI, works offline.
- Existing files are never moved, renamed or converted without approval. Conversion creates a new lesson,
  keeps the original and reports what it could not convert.
- New items are placed automatically within the chosen layout.
- Pages refer to each other by ID, so moving a page does not break links.
- Configured paths are relative, stay inside the repository, and are validated like any other path.

Still to decide in Phase 1: where the config file lives when the workspace is a subfolder.

### D8. Rich text is a list of styled runs (2026-12-29)
Settles Q2. Text inside a block is `[{"text": "Hello", "marks": [{"type": "bold"}]}]`; `marks` is left out when
empty, a line break is `\n`, and marks are objects so that links can carry a target later. Tiptap's own JSON is
never stored. Heading levels run from 2 to 6 because the page title is level 1.
The editor shows a block as an uneditable placeholder whenever it cannot represent it exactly: unknown types,
newer versions, unknown marks or malformed data. Saving goes through `split_page`/`join_page`, which change only
the fields the editor names, so unknown fields survive.
A formula inside a sentence is a run with the mark `math`, whose text is LaTeX. Versions that do not know the mark
warn and keep it, and still show the source.

### D9. One TypeScript renderer, run wherever the page is built (2026-12-29)
Settles Q1. `packages/renderer` turns a page into HTML for the studio preview, for export in the browser and for
Node. Tests check that Node and the browser give identical bytes and that the preview has the same markup.
CI builds will use Node; the desktop and mobile apps run the renderer in their own webview, so they do not need
Node. Rust plans a build (which pages, links, navigation) and never produces page HTML itself.
- Renderer code uses no effects, browser APIs, clock or random values, so output depends only on the page.
- Equations are rendered to HTML and MathML at build time. Published text pages need no JavaScript.
- The renderer reads parsed JSON, so it may round integers beyond 2^53; it must never be used to write source.

### D10. Simulation math is the same code on every platform (2026-12-29)
Settles Q3. Simulation code uses `libm` with its `arch` feature off, never `f64::sin` and friends, so native and
WASM results match to the last bit; tests require exact equality, not a tolerance. Tolerances apply only against
textbook formulas: gradient descent on `w^2` stays within a relative error of `(n + 1) * 1e-15` after `n` steps.
- Derivatives are exact (forward-mode automatic differentiation), not finite differences.
- Repetition exists only as an iteration node with a fixed step count. Any other loop is rejected.
- A run has a budget of operations and recorded values. Exceeding it is an error.
- When a value overflows inside an iteration, the steps before it are kept and the stop is reported, so authors
  can show divergence. No output ever contains NaN or infinity.

The graph format itself is a prototype. Settle it, with unknown-node preservation, when Phase 3 starts.

### D11. Code runs in a sandboxed frame, inside a worker (2026-12-29)
`packages/sandbox` runs JavaScript and Python (Pyodide) examples. It works from a plain static host, without
cross-origin isolation headers. Each part has one job:
- The iframe has `sandbox="allow-scripts"` and never `allow-same-origin`, so it has no access to site storage.
- Its own content security policy blocks the network, and the worker inherits it. The site fetches the Python
  files (about 13 MB, self-hosted) and passes them in.
- The snippet runs only in the worker, so an endless loop cannot freeze the page. Removing the frame ends it.
- Time limits are kept by the site and output limits by the frame, both out of the snippet's reach.
- Every run starts from nothing. A classic worker is used because Chromium cannot start a module worker here.

Known problem: in Safari's engine (Pyodide 314.0.8), Python code that awaits a *failing* browser call hangs until
the time limit. Ordinary `await`, `asyncio.sleep` and Python exceptions work. Retest when updating Pyodide.

`sandbox.html` is a separate file, not `srcdoc`, because `srcdoc` would inherit the policy of the host page.

### D12. Tauri 2 shell with no commands (2026-12-29)
Settles Q4. `apps/studio-native` wraps the same web studio build for desktop and Android, using Tauri 2 (2.13.1;
version 3 is still an alpha). It defines no native commands and grants no capabilities yet, so page content has
nothing to call. It is a separate Cargo workspace so the core crates build without system web view libraries.
- Linux, Windows and macOS: CI starts the real app, writes a page, restarts it and reads the page back.
- Android: checked on a phone (Xiaomi 2107113SI, Android 14, 2026-12-29), including a force-stop. Not in CI. `gen/android` is generated and not committed until we need to change it.
- iOS: **not covered.** It needs an Apple developer account and a real device. Nothing may claim iOS support before that.
- The app ID `io.github.tah00r.hypomnema` is provisional. Changing it after a release would orphan saved work.

### D13. GitHub App with a small broker (2026-12-29)
Settles Q5. `services/github` (first `services/github-auth`, see D28) signs people in with a GitHub App and makes commits for them. A static site
cannot do this alone: GitHub requires the client secret to exchange a sign-in code. Checked against GitHub's docs
and against GitHub itself on 2026-12-29.

| Step | GitHub endpoint |
| --- | --- |
| Sign in | `github.com/login/oauth/authorize` with `state` and PKCE (S256) |
| Exchange the code | `POST github.com/login/oauth/access_token` with the client secret and `code_verifier` |
| List repositories | `GET /user/installations`, then `/user/installations/{id}/repositories` |
| Read a branch head, commit | GraphQL `repository.ref`, `createCommitOnBranch` with `expectedHeadOid` |
| Sign out | `DELETE /applications/{client_id}/token` |

- **Permissions:** Contents read and write; Pages read and write is optional (D18). Pull requests and Workflows are added when Phase 5 needs them.
  `http://localhost` callback addresses work, although the docs do not say so.
- **The browser holds only a random session cookie:** `HttpOnly`, `SameSite=Strict`, and `__Host-` with HTTPS.
  Changes are accepted only from the studio's exact origin.
- **Tokens** last 8 hours. They lived only in memory at first; D28 stores them encrypted. Refresh tokens are not kept yet, so people then sign in again.
- **No overwriting:** GitHub checks the expected head and moves the branch in one step. The docs do not describe
  the error for a moved branch, so the broker compares the head itself and answers 409 with the current one.
- **A closed page may miss the result of a commit that succeeded.** The broker always finishes and logs it. The
  studio must therefore compare content with the branch before it retries or reports a conflict (Phase 5).
- **`.github` cannot be changed** through this endpoint. Installing the publishing workflow gets its own step.
- **Hosting:** the studio and broker must share a site (such as `app.` and `auth.` of one domain), or the strict
  cookie will not be sent.

### D14. Project files (2026-12-29)
`crates/document` turns a set of files into a project tree and turns each structural edit into a list of file
changes. It does no I/O, so browser storage, desktop folders and GitHub all use the same code.

- **`hypomnema.config.json`** at the top holds the title and the author's folders (D7). The folders may not overlap,
  leave the project, or be in `.git` or `.github`.
- **Folders are chapters.** `_module.json` in a folder gives its title and the order of its items.
- **Order is a list of IDs.** Items missing from the list come last, and IDs without a file are kept with a warning,
  so files added or removed outside the app never break a project.
- **A damaged file is reported, not hidden.** It stays in the tree, and can be moved or removed unchanged.
- **Removing a chapter removes its whole folder,** including files we do not know. The studio must say so first.
- **Layout detection uses file paths only.** A repository with other work gets one new folder for everything of ours.

### D15. Workspaces in the browser (2026-12-29)
IndexedDB holds one record per file, by workspace and path, so a workspace is the same set of files everywhere.

- **Structural edits read, compute and write in one transaction,** so they start from what is stored, not from what
  a tab shows, and are stored completely or not at all.
- **Page saves name the revision they are based on.** If the page was changed, moved or deleted in another tab, the
  save is refused and the author can still export.
- **Pages from the first version** are moved into "My workspace" once, in one transaction. Only an address used
  twice changes. What cannot be read is kept as it is and shown as damaged.
- **Text files only for now.** Images need their own storage when the first asset feature arrives.

### D16. Saving to GitHub (2026-12-29)
A workspace remembers its repository, branch, the commit it last agreed with, and the text of every project file at
that commit (the base).

- **Only project files change.** The review lists every file before anything is sent. A deletion can only be a file
  that was in the base. Files we cannot read, such as images, are left alone, and a new file may not replace one.
- **Newer work on GitHub is merged per file** against the base. If a file changed on both sides, the author picks one.
  Keeping their own is the default, because GitHub's version stays in its history. Merging inside a file is Phase 5.
- **A commit whose reply was lost** needs nothing special: both sides then hold the same text, so nothing is left to
  save (see D13).
- **Files are read by Git ID at one exact commit,** and the ID is computed again from the text received. This finds
  unchanged files without reading them and refuses text that did not arrive exactly.
- **Symbolic links and submodules are ignored.** Repositories need at least one commit, because GitHub's commit
  mutation needs a head to build on.
- **Public repositories get a warning** each time, because `visibility: private` only affects the published site.
- **GitHub features exist only if the build has a broker address** (`BROKER_URL`), which is also the only other
  address the content security policy allows.

### D17. The website (2026-12-29)
`plan_site` in Rust decides which pages the website has, their addresses and their order. `renderSite` turns that plan
into files. The renderer never looks for pages itself, so private pages cannot slip in.

- **Addresses follow folders:** the chapter's folder name, then the page's `slug`. A public top-level page with the
  slug `home` or `index` opens the start page; any other page keeps its own address. Chapters without public pages are left out, including their names.
- **Problems block the website:** two pages with one address, an address that is not valid, or a page from a newer
  version. No page is ever left out silently.
- **Style is stored apart from lessons,** in `site` of the config and `color` and `description` of a chapter. Themes
  and colors are names from fixed lists, so no CSS from a project reaches a page. An unknown name is kept, gives a
  warning and shows as the first one.
- **One theme for the whole website, one color per chapter.** Chapters inside take the color of the one around them.
- **Pages have no scripts** and only relative links, so the same files work at a domain root, in a subfolder and, with
  `index.html` in the links, straight from a folder.
- **`setPublic` is the only edit that changes visibility.** It decides what the next website holds. It publishes
  nothing.
- **The preview frame has `allow-same-origin` but never `allow-scripts`.** The studio follows its links from outside.
- **The studio's own look** is a setting of the browser and is not stored in projects.

### D18. Publishing (2026-12-29)
The broker's `/site` puts the finished website on the branch `gh-pages` of the workspace's repository, which GitHub
Pages serves. Checked against GitHub's REST docs for Git trees, commits, refs and Pages, version 2026-03-10.

- **One commit replaces the whole website.** Nothing is visible until the branch moves, and it moves only if it is
  still where the author's review started (`force: false`). The first commit has no parent, so the branch shares
  nothing with the lessons.
- **The studio cannot name a branch.** Publishing writes `gh-pages` and nothing else.
- **Websites from elsewhere are left alone.** A `gh-pages` branch without our marker file, or Pages set to another
  source, is refused. A `CNAME` file (the site's own domain) is kept.
- **The review lists every public page** and what is new, changed or removed, by comparing Git IDs. What was reviewed
  is exactly what is sent.
- **Turning Pages on** needs the app's Pages permission and a person who may change that setting. Without them the
  website is still stored and the studio explains the three clicks on GitHub.
- **Removed pages stay in the branch's history.** The review says so.

### D19. Backup and earlier versions (2026-12-29)
- **A backup is a ZIP of the workspace's files in their folders,** exactly as stored, so it can also be read without
  Hypomnema. It leaves out the history and the GitHub connection.
- **Opening a backup always makes a new workspace** and never changes an existing one. Its size is checked before
  unpacking. Files outside the project's folders are left out, and the studio names them.
- **A page's old source is kept in the same transaction that replaces it:** when a deletion, GitHub or an opened file
  replaces it, and at most every ten minutes while someone writes. Versions belong to the page's ID, so moving a page
  keeps them. The last 50 are kept, in this browser only.
- **Restoring brings back title and content.** Address and visibility stay as they are, and deleted pages come back
  private, so restoring can never publish anything.
- **A full disk stops saving and says so.** Nothing is deleted to make room; the author can erase the history. The
  tests imitate the browser's error, because Chromium ignores a reduced quota in test windows.

### D20. Lists, code, tables, quotes, boxes and links (2026-12-29)
All are blocks of version 1; none changes an earlier one.

- **One text per list item and table cell.** An item may also hold one inner list. This keeps the format small and
  lets the editor show every valid block exactly. Joined cells are taken apart when pasted.
- **`callout`** is a box of a fixed kind: note, tip, warning, definition, theorem, proof or example. Names, not
  styles, so themes and later numbering can treat them properly.
- **A `link` style has one `href`:** `http`, `https`, `mailto`, or `page:` and a page's ID. The same rule is in Rust
  and in the renderer, which shows the text alone for anything else.
- **Links between pages use the ID,** so they survive moving and renaming. On the website a link to a page that is not
  public is shown as plain text and reveals nothing.
- **A block with inner details we do not know is not opened for editing.** The editor rebuilds items and cells, so it
  could not keep them.

### D21. Pictures (2026-12-29)
- **An `image` block names a file inside the assets folder,** with a description, and optionally a caption, a size and
  the picture's measurements. The folder itself is not in the block, so it can be moved.
- **PNG, JPEG, GIF, WebP and SVG.** In the browser, picture files are stored as Base64 beside the text files, so
  saving, comparing and merging treat both alike. The Rust core only sees their paths.
- **Photos are written anew when added.** That removes hidden details such as the place where they were taken, and
  limits them to 2400 pixels. Pictures that came with a repository or backup are never changed.
- **SVG files with programs in them are refused** when added. Pages show SVG only through `<img>`, where browsers do
  not run any.
- **The website has only pictures that public pages show.** Unchanged ones are not sent again, because GitHub limits
  how many new files it takes in a minute.
- **A large save becomes several commits,** pictures first, so that no commit has a page without its picture.
- **Pictures that no page uses any more stay in the folder.** A page's earlier versions may still need them.

### D22. Markdown notes become lessons (2026-12-29)
- **A new crate, `hypomnema-markdown`,** converts text to blocks and folders to chapters. It uses `pulldown-cmark` as a
  parser only. Like the other core crates it reads nothing itself; the studio gives it texts and paths.
- **Notes are copied, never changed or linked.** Each lesson has the field `importedFrom` with its note's path. A later
  change to the note does not reach the lesson.
- **What does not fit is moved, kept as text or code, or named in a report,** never dropped silently: HTML, comments,
  other details at the top, pictures on other websites, and code or pictures inside lists. A test mixes Markdown at
  random and checks that every word is still there or reported.
- **Links to other chosen notes lead to their lessons,** including `[[Name]]`. Links to other files lead to GitHub.
- **Only pictures that a chosen note shows are copied,** and SVG files with programs in them are left out.
- **The author chooses the notes.** READMEs are offered but not ticked. All lessons start private, and nothing is sent to
  GitHub until the author saves.

### D23. Simulations in lessons (2026-12-29)
- **A `simulation` block holds a scene:** sliders, an optional function `f(x)`, curves, and steps that build on each
  other. It is the form authors edit. The graph of D10 stays a prototype for the later composer (Phase 3).
- **Formulas are data.** Our own parser reads them; nothing in a lesson is ever run as a program. `f(…)` and its exact
  slope `f'(…)` can be used in them.
- **Every run is bounded:** 12 items per list, 1,000 steps, 241 points per curve and 5 million operations. Values
  beyond 1e100 count as growing without limit; the steps before are shown.
- **Pages contain a finished picture,** its numbers and a sentence, drawn with the author's values. That is what readers
  see without JavaScript, and in "Save as web page", which stays free of scripts.
- **On the website a player makes the picture live.** It is one file from the website itself, with the same Rust code as
  WebAssembly inside (about 155 KB to download). Only pages with a simulation load it, and only their security policy
  allows a script: `script-src 'self' 'wasm-unsafe-eval'`. All other pages still allow none.
- **In the studio's previews the studio makes it live,** so the website preview's frame still runs no scripts.
- **Wrong formulas are not page errors.** The block shows what is wrong and where, and the page can still be saved.
- **Templates belong to the studio,** not to the engine or the format. A lesson keeps its own copy.

### D24. Website layouts (2026-12-29)
- **A layout arranges pages, a theme styles them,** and any two work together. The layouts are `cards`, `list`, `guide`
  and `paper`: names from a fixed list, like themes, in `site.layout`.
- **Numbers are made when the website is built** and never stored, so moving a page cannot leave a wrong one.
- **`layout`, `numbered` and `authors` are left out of the file while unused,** so existing projects do not change. The
  studio always gets every field.

### D25. Formulas are written as they look (2026-12-29)
- **MathLive (MIT) is the default editor for formulas,** with buttons for symbols. LaTeX stays the format in files, and
  "Edit as code" shows it. The choice is remembered per browser.
- **Opening a formula never changes it.** The visual editor is used only if what it would write means the same (equal
  MathML from KaTeX). Otherwise the author gets the code.
- **It writes only what KaTeX can show:** its own commands are translated, and shortcuts for unknown symbols left out.
- **It is loaded after the page,** in its own file, and is not part of published websites.

### D26. Videos (2026-12-29)
- **A `video` block has a `url` or a `file`,** never both. Until the author chooses it has neither, which is valid.
- **YouTube and Vimeo play inside the page, other links stay links.** The frame waits, folded away, in a `<details>`
  element. Browsers load a lazy frame only when it is unfolded, so this needs no script and readers are not tracked by
  opening the page. Only pages with such a video allow these two sites, and nothing else, in a frame.
- **Attached files are MP4 or WebM up to 10 MB,** kept beside pictures. The GitHub service can pass on no more (D28).
  The place that phones write into videos is replaced by zeros.
- **Large files go to GitHub one by one, before the website that names them.** The website still changes in one step.
- **"Save as web page" and the website preview show links,** because players need scripts and an address on the web.

### D27. Editing together (2026-12-29)
The scope (§7.3) left this out of the first version. The author asked for it, so it is in, without a database.
- **Who:** people who can change the workspace's repository on GitHub. The GitHub service asks GitHub each time someone
  connects, and at least once an hour. It is off until **Edit together** is pressed, and then on for that workspace.
- **How:** Yjs merges the text in each browser, and the service only passes messages on, without reading or keeping them.
  Every browser goes on saving the whole page as before, so losing the service loses nothing. GitHub stays the copy
  that counts, and nothing is saved there or published by itself.
- **Documents that were made separately are never merged,** because that would double every paragraph. The first person
  on a page names the document. Someone who comes with a different text gets the shared one, keeps their own under
  Earlier versions, and can use it for everyone with one press.
- **Only studios that know the same blocks meet.** The name of the room depends on them. Otherwise an older studio would
  remove blocks that it does not know from everyone's page.
- **Shared are** the title, the text, and the pictures and videos in it. Address, visibility and chapters go through GitHub.
- In a formula, simulation or other box with fields, the last change to a field counts. Only text is merged by letter.
- Browsers send `ping` every 20 seconds, so that both sides notice a connection that broke without a word.

### D28. One free address on Cloudflare (2026-12-29)
The author needs hosting that costs nothing and does not go to sleep. Free servers sleep or no longer exist, so the
service is now a Cloudflare Worker, `services/github`, in TypeScript. It replaces the Rust program, because two versions of the
same checks would drift apart. Limits were checked against Cloudflare's docs on 2026-12-29.
- **The studio has the same address.** The session cookie is `SameSite=Strict`, and `workers.dev` addresses count as
  separate sites. It also means that there is only one thing to put online.
- **Calls to GitHub are made in a Durable Object,** one for each sign-in. A plain request on the free plan gets 10 ms of
  computing, too little for a large picture; a Durable Object gets 30 seconds.
- **Tokens are stored, encrypted with a key that only the browser's cookie can make.** A Worker has no lasting memory. The
  object's name is a hash of the same cookie, so the storage alone opens nothing. An alarm deletes it on expiry,
  and signing out deletes it at once.
- **Each page edited together is an object** that sleeps between messages while the connections stay open. Asleep it
  costs nothing. What it must remember is attached to the connections.
- **Limits:** 20 MB for each request, because an object has 128 MB of memory and holds a few copies. So videos may have 10 MB,
  and pictures of a website beyond 30 are sent ahead of it, because one call may make 50 requests.
- **Pictures are sent to the browser as they arrive,** not as Base64 in JSON. They are marked as downloads without rights.
- **Cloudflare's own logs are off,** because they would hold addresses with sign-in codes.
- **When a daily limit is reached** GitHub features and editing together stop until the next day. Writing goes on, because
  the studio keeps everything in the browser.

### D29. The apps for desktop and Android (2026-12-29)
The same studio in a Tauri window. Everything that differs is in `native.ts`, `native` builds and `apps/studio-native`.
- **People sign in with their own browser,** where they may be signed in to GitHub already, and which GitHub asks apps to
  use. The browser comes back with a link, `hypomnema://signed-in?code=…`. Any program can claim such links, and
  anyone can send someone a sign-in address. So the code is worth nothing without a secret that never leaves
  the app that began, as in PKCE. It works once, for ten minutes, and can be pasted by hand.
- **The app keeps its session secret itself** and sends it in a header, not a cookie. The service accepts it only
  from the two addresses that Tauri gives apps. GitHub's token stays with the service (D13, D28).
- **Two ways out of the page, both in Rust:** `save_file`, which always asks where, and links, which open in the
  browser. No plugin is open to the page. The window itself shows only the studio and the two video players.
- **Questions use our own dialog.** The dialog plugin replaces `confirm` with one that answers later, which counts as yes.
- **YouTube and Vimeo refuse pages without a web address.** That is what macOS and Linux apps are, so there they are links.
- **An AppImage's libraries break the system's programs,** so `appimage.rs` starts the browser and registers links without them.
- **Android** has its own `MainActivity.kt` for the keyboard and the back button. The rest of its project is generated.
- **Releases** are built by GitHub for a tag and wait as a draft. Android's signing key is a repository secret, and
  updates only install with the same one. Windows and macOS warn, because their certificates cost money.
- **Not yet:** updates by themselves, folders on the computer (P1.7), and iOS, which needs a Mac and a paid account.

## Open

| # | Question | Leaning | Settled by |
| --- | --- | --- | --- |
| Q6 | `gix` or `git2`? | Undecided. Compare push, auth and Android builds. | Phase 5 |
| Q7 | License | MIT proposed; needs owner confirmation and a dependency review | Before first public push |
