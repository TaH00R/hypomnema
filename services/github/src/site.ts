import { forbidden, stale } from "./error.ts";
import { isFailure, shaOf, type Entry, type Repository } from "./github.ts";
import type { Website } from "./input.ts";

// Publishes a website: its files go to a branch of their own, which GitHub Pages serves. No
// other branch is ever written here.

const BRANCH = "gh-pages";
/** Shows that a branch holds a website from here, so that replacing all of it is safe. */
const MARKER = "site-files/hypomnema.txt";
/** Turns off GitHub's own page builder. */
const NO_JEKYLL = ".nojekyll";
/** GitHub puts the site's own domain here. Losing it would take the domain down. */
const DOMAIN = "CNAME";
export const OUR_SITE_FILES = [MARKER, NO_JEKYLL, DOMAIN];

/** `unknown`: this app may not see or change the setting; the person has to look on GitHub. */
type Pages = { state: "on"; url: string } | { state: "off" | "unknown" };

/** What is published now. Fails if the repository has a website from somewhere else. */
export async function readSite(repository: Repository) {
  const { head, private: isPrivate } = await repository.findHead(BRANCH);
  let files: Entry[] = [];
  if (head !== null) {
    const tree = await repository.tree(head);
    files = tree.files;
    if (tree.truncated || !files.some(({ path }) => path === MARKER)) {
      throw forbidden(
        `this repository already has a branch ${BRANCH} that Hypomnema did not make. ` +
          "It was left alone. Use another repository for this website",
      );
    }
  }
  return { head, private: isPrivate, files, pages: await readPages(repository) };
}

async function readPages(repository: Repository): Promise<Pages> {
  let pages;
  try {
    pages = await repository.api("pages");
  } catch (error) {
    if (isFailure(error, "notFound")) return { state: "off" };
    if (isFailure(error, "refused")) return { state: "unknown" };
    throw error;
  }
  return checkPages(pages);
}

function checkPages({ source, build_type, html_url }: any): Pages {
  if (build_type === "workflow" || source?.branch !== BRANCH || source?.path !== "/") {
    throw forbidden(
      "this repository already has another website. It was left alone. Use another repository for this one",
    );
  }
  return /^https?:\/\//.test(html_url) ? { state: "on", url: html_url } : { state: "unknown" };
}

/** Replaces the website with one new commit, and turns GitHub Pages on if it is off. */
export async function publish(repository: Repository, website: Website) {
  const now = await readSite(repository);
  if (now.head !== website.expectedHead) throw stale(now.head);

  const blob = { mode: "100644", type: "blob" };
  const tree: object[] = [
    { path: MARKER, ...blob, content: "Hypomnema made this branch and replaces it with every publish.\n" },
    { path: NO_JEKYLL, ...blob, content: "" },
  ];
  for (const { path, content, base64 } of website.files) {
    // A tree takes only text directly.
    tree.push({ path, ...blob, ...(base64 ? { sha: await repository.addBlob(content) } : { content }) });
  }
  for (const { path, id } of website.kept) tree.push({ path, ...blob, sha: id });
  const domain = now.files.find(({ path }) => path === DOMAIN);
  if (domain) tree.push({ path: DOMAIN, ...blob, sha: domain.id });

  const post = (path: string, body: object) => repository.api(path, "POST", body);
  const commit = shaOf(
    await post("git/commits", {
      message: "Publish website",
      tree: shaOf(await post("git/trees", { tree })),
      parents: now.head === null ? [] : [now.head],
    }),
  );

  // Nothing was visible until here. GitHub moves the branch only if it still is where the new
  // commit starts, so a website published in the meantime is not lost.
  try {
    if (now.head === null) await post("git/refs", { ref: `refs/heads/${BRANCH}`, sha: commit });
    else await repository.api(`git/refs/heads/${BRANCH}`, "PATCH", { sha: commit, force: false });
  } catch (error) {
    const { head } = await repository.findHead(BRANCH);
    if (head !== commit) throw head === now.head ? error : stale(head);
  }

  let { pages } = now;
  if (pages.state === "off") {
    // The website is stored already. If this fails, the person can do it on GitHub.
    try {
      pages = checkPages(await post("pages", { build_type: "legacy", source: { branch: BRANCH, path: "/" } }));
    } catch {
      pages = { state: "unknown" };
    }
  }
  return { head: commit, pages };
}
