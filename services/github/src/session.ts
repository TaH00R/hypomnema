import { DurableObject } from "cloudflare:workers";
import { Failure, signedOut } from "./error.ts";
import { Account, revoke, type Env } from "./github.ts";
import { checkBranch, checkId, checkOid, checkRepository, readBlob, readBlobs, readCommit, readWebsite } from "./input.ts";
import { publish, readSite } from "./site.ts";

interface Stored {
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
  expires: number;
}

/**
 * One person's sign-in, or one that has begun. The object is found by the hash of a secret that
 * only the browser has, and the token is encrypted with that secret. So whoever reads the
 * storage cannot use it. Everything here is deleted when it expires.
 *
 * Calls to GitHub are made here too: an object may work for longer than a plain request.
 */
export class Session extends DurableObject<Env> {
  async begin(secret: string, value: string, seconds: number) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyOf(secret), new TextEncoder().encode(value));
    const expires = Date.now() + seconds * 1000;
    await this.ctx.storage.put<Stored>("value", { iv, data, expires });
    await this.ctx.storage.setAlarm(expires);
  }

  private async read(secret: string): Promise<string | null> {
    const stored = await this.ctx.storage.get<Stored>("value");
    if (!stored || stored.expires <= Date.now()) return null;
    const { iv, data } = stored;
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, await keyOf(secret), data));
  }

  /** Returns what `begin` stored, once. */
  async take(secret: string): Promise<string | null> {
    const value = await this.read(secret);
    await this.end();
    return value;
  }

  private async end() {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  override async alarm() {
    await this.end();
  }

  async signOut(secret: string) {
    const token = await this.take(secret);
    // Signed out here either way; an unrevoked token still expires by itself.
    if (token) await revoke(this.env, token).catch(() => console.log("a token could not be revoked"));
  }

  /** The secret is in a header of its own, which the Worker sets. */
  override async fetch(request: Request): Promise<Response> {
    try {
      const token = await this.read(request.headers.get(SECRET)!);
      if (token === null) throw signedOut();
      return await answer(new Account(this.env, token), request);
    } catch (error) {
      if (error instanceof Failure) return error.reply();
      throw error;
    }
  }
}

export const SECRET = "X-Session-Secret";

const keyOf = async (secret: string) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`key ${secret}`));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
};

async function answer(account: Account, request: Request): Promise<Response> {
  const { pathname, searchParams } = new URL(request.url);
  const [, , , owner, name, action] = pathname.split("/").map(decode);
  if (owner === undefined) return Response.json(await account.repositories());
  checkRepository(owner, name!);
  const repository = account.repository(owner, name!);
  const query = (key: string, check: (value: string) => void) => {
    const value = searchParams.get(key) ?? "";
    check(value);
    return value;
  };
  switch (`${request.method} ${action}`) {
    case "GET head":
      return Response.json(await repository.head(query("branch", checkBranch)));
    case "GET tree":
      return Response.json(await repository.tree(query("commit", checkOid)));
    // Changes nothing; a POST only because the list of files can be long.
    case "POST files":
      return Response.json({ texts: await repository.texts(await readBlobs(request)) });
    case "GET blob":
      return repository.blob(query("id", checkOid));
    case "POST blob":
      return Response.json({ id: await repository.addBlob(await readBlob(request)) });
    case "POST commits":
      return Response.json({ head: await repository.commit(await readCommit(request)) });
    case "GET site":
      return Response.json(await readSite(repository));
    case "POST site":
      return Response.json(await publish(repository, await readWebsite(request)));
    default: {
      // Only `live` is left; see `ROUTES`.
      const [branch, page] = [query("branch", checkBranch), query("page", checkId)];
      query("lineage", checkId);
      const login = await repository.writer();
      // GitHub ignores case in these two. A space can be in no part.
      return Response.json({ login, room: `${owner}/${name}`.toLowerCase() + ` ${branch} ${page}` });
    }
  }
}

function decode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return "%";
  }
}
