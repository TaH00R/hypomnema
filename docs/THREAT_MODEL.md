# Threat model

Who we defend against: someone who writes a page, project or course that another person opens; someone who tricks
a user into pasting or importing content; and a website that tries to use the studio or the GitHub service.
We do not defend against malware on the user's device, malicious browser extensions, or authors attacking themselves.

What must be protected: an author's unpublished pages, their GitHub access, a reader's notes, and the integrity of
published pages.

"Planned" means the feature does not exist yet; the named test must exist before it ships.

| # | Boundary | What could go wrong | Control | Test |
| --- | --- | --- | --- | --- |
| 1 | Opening a page file | Malformed or hostile JSON corrupts work or crashes the studio | Rust parses it (nesting limited by `serde_json`); replacing a saved page asks first | `studio.spec.ts`: broken file; `page.rs` |
| 2 | Opening a file or project of extreme size | The tab runs out of memory | Planned: size limits before parsing | Phase 1 import tests |
| 3 | Project paths and layout config (D7) | `../` or links write outside the project | IDs and slugs cannot hold separators. Planned: relative paths only, links resolved before use | `page.rs`: problems; Phase 1 path tests |
| 4 | Pasting HTML | Pasted markup claims to be a block and breaks saving or adds script | Editor keeps only known nodes; claimed block source must be read back by Rust | `studio.spec.ts`: paste and cut. Hostile paste: Phase 1 |
| 5 | Showing page content in the studio and on sites | Script or links hidden in text, titles or formulas | React escaping; KaTeX with `trust` off and size limited; no raw HTML blocks | `render.spec.ts`: never treated as HTML |
| 6 | A rendering flaw in the studio | Injected script reads pages or tokens | Security policy: own scripts only, own server only | `studio.spec.ts`: injected scripts |
| 7 | A saved web page | It tracks readers or loads code | No scripts; policy blocks all network | `render.spec.ts`: no requests |
| 8 | SVG, images and embeds | Script inside SVG, tracking images | Planned: sanitize SVG, show it as an image, no remote images by default | Phase 2 asset tests |
| 9 | Running code examples | Reads pages or tokens, contacts servers, freezes the tab | D11: opaque origin, no network, worker, time and output limits; runs only on request | `sandbox.spec.ts` |
| 10 | Running simulations | Endless or huge work | No general code; fixed step counts and a budget (D10, D23) | `graph.rs`: runaway; `scene.rs`: work_is_bounded; `simulations.spec.ts`; `simulation.test.ts` |
| 11 | Two tabs or devices | Newer work is overwritten | Revision check on every save; commits name the head they are based on; per-file merge | `studio.spec.ts`, `workspaces.spec.ts`: stale tab; `service.test.ts`: stale commit; `github.spec.ts` |
| 12 | Publishing | A private page goes public | Private by default, unknown visibility counts as private, publishing is a separate step that lists files | `page.rs`: visibility; Phase 4 export tests |
| 13 | Studio to GitHub service | Another site acts as the user (CSRF), replayed logins, open redirects | Strict cookies, exact origin check, `state` that works once and only in the browser that started it, PKCE, fixed return address | `service.test.ts`: other sites; sign-in links |
| 14 | Service to GitHub | Service reaches repositories or hosts it should not | Fixed hosts, no redirects followed, user tokens limited by GitHub to what both person and app can reach, checked names and paths, size limits | `service.test.ts`: unsafe requests |
| 14a | Studio to public website | A private page or someone else's website is published or replaced | Rust plan without private pages, review of every page, one fixed branch, marker file, no forced updates | `site.rs`: nothing private; `site.spec.ts`: downloaded website; `publish.spec.ts`; `service.test.ts`: a website from elsewhere |
| 14b | Editing together | Strangers read or change a page, or fill the service's memory | Off by default; exact origin check; write access asked from GitHub at every connection; limits on people and message size; nothing is stored or logged | `service.test.ts`: people on a page; `live.spec.ts`: without the switch |
| 14c | Files from a co-author | A name or picture that attacks the studio, or a request for files that are not shared | Only files used in the page are given out; fixed name pattern; SVG with programs refused | `live.spec.ts`: no other files |
| 15 | Service secrets and logs | App key or page content leaks | Secret only from the environment; tokens stored encrypted with a key made from the browser's cookie, and deleted on expiry (D28); Cloudflare's logs off; our logs hold route patterns and status codes | `service.test.ts`: without showing secrets |
| 16 | Content from a shared repository | A co-author's commit attacks the studio | Treated exactly like an opened file (1 to 5); folders checked in Rust; Git IDs verified | `github.spec.ts`: broken project. Phase 5 import tests |
| 17 | Page content to native commands | Content calls file or process commands in the desktop or mobile app | One command, `save_file`, which always asks the person where to; no plugin open to the page; the window shows only the studio and two video players, other links open in the browser | `lib.rs`: only the studio opens; `native.spec.ts` |
| 17a | Browser to app | Someone else gets the sign-in, or an app is signed in to a stranger's account | The code needs a secret that only the app that began has, works once, for ten minutes; strict pattern before it reaches the page; ignored if no sign-in was begun; secrets accepted only from app addresses | `service.test.ts`: an app gets the sign-in; `lib.rs`: only a plain code; `native.spec.ts`: nobody asked for |
| 18 | Our own builds | A bad dependency or CI action | Lockfiles, actions pinned by commit, read-only CI token. Planned: dependency audit | CI; Phase 7 audit |

## Known limits

- A snippet can use a lot of memory and processor time until its time limit. Browsers offer no smaller limit.
- Code isolation relies on the browser's sandbox. A browser flaw could break it; keeping browsers updated is the
  only defence we can offer.
- Other sites on the same `user.github.io` address share storage with the studio. The hosted studio therefore
  needs its own domain, and this must be settled before GitHub access is stored anywhere.
- Marking a page private keeps it off the site, not out of a public repository.
- The names shown while editing together come from the other browsers. Someone with write access could show another name.
- The service that passes these messages on could read them, so it must be run by someone the authors trust.
- Answers to quizzes and hidden solutions are visible in a site's files.
