/** An error as the studio sees it. Never holds anything GitHub said about credentials. */
export class Failure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** The branch's real head, when a commit was refused because it moved. */
    readonly currentHead: string | null = null,
  ) {
    super(message);
  }

  reply(): Response {
    const { code, message, currentHead, status } = this;
    return Response.json({ code, message, currentHead }, { status });
  }
}

export const invalid = (message: string) => new Failure(400, "invalid", message);
export const signedOut = () => new Failure(401, "signedOut", "connect to GitHub first");
export const forbidden = (message: string) => new Failure(403, "forbidden", message);
export const notFound = () =>
  new Failure(404, "notFound", "that repository or branch does not exist, or Hypomnema has no access to it");
export const stale = (head: string | null) =>
  new Failure(409, "stale", "the branch has changed since you last loaded it", head);
/** GitHub itself said that this is not allowed. */
export const refused = () =>
  new Failure(502, "refused", "GitHub refused the request. You may have reached its limit; try again later");
export const fromGitHub = (message: string) => new Failure(502, "github", message);
export const unexpected = () => fromGitHub("GitHub sent an unexpected reply");
