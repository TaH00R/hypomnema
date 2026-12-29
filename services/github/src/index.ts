// Connects the studio to GitHub, on Cloudflare (D28).
//
// The browser only ever holds a random session cookie. The app secret and GitHub tokens never
// reach it, and are never logged. See D13 in `docs/DECISIONS.md` and rows 13 to 15 of
// `docs/THREAT_MODEL.md`.

import { Failure, forbidden, invalid } from "./error.ts";
import { exchangeCode, gitHubUrl, type Env as Settings } from "./github.ts";
import { Room } from "./room.ts";
import { SECRET, Session } from "./session.ts";

export { Room, Session };

interface Env extends Settings {
  SESSIONS: DurableObjectNamespace<Session>;
  ROOMS: DurableObjectNamespace<Room>;
}

const LOGIN_SECONDS = 10 * 60;
/** What is allowed below a repository's address. */
const ACTIONS: Record<string, string[]> = {
  head: ["GET"],
  tree: ["GET"],
  files: ["POST"],
  blob: ["GET", "POST"],
  commits: ["POST"],
  site: ["GET", "POST"],
  live: ["GET"],
};

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const work = serve(request, env);
    // A commit already sent to GitHub must be followed through, even if the page closes.
    ctx.waitUntil(work.then(() => {}));
    return work;
  },
} satisfies ExportedHandler<Env>;

async function serve(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const place: Place = {
    here: env.PUBLIC_URL ?? url.origin,
    studio: env.STUDIO_URL ?? url.origin,
  };
  const { method } = request;
  const route = routeOf(url.pathname);
  let response: Response;
  try {
    if (method === "OPTIONS") response = new Response(null, { status: 204 });
    else if (!route) response = new Failure(404, "notFound", "there is nothing here").reply();
    else if (method !== "GET" && !isStudio(request, place)) throw forbidden("this request did not come from the studio");
    else response = await answer(route, request, env, place);
  } catch (error) {
    // Never the error itself, which could hold anything.
    response = error instanceof Failure ? error.reply() : new Response(null, { status: 500 });
  }
  // The route's pattern and the status only: never addresses, bodies or headers.
  if (route && method !== "OPTIONS") console.log(`${method} ${route} ${response.status}`);
  if (response.webSocket) return response;
  const result = new Response(response.body, response);
  const { headers } = result;
  headers.set("Cache-Control", "no-store");
  // The callback address holds a one-time code that must not leak onward.
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("X-Content-Type-Options", "nosniff");
  if (place.studio !== place.here) {
    headers.set("Access-Control-Allow-Origin", new URL(place.studio).origin);
    headers.set("Access-Control-Allow-Credentials", "true");
    headers.set("Access-Control-Allow-Headers", "content-type");
    headers.set("Access-Control-Allow-Methods", "GET, POST");
  }
  return result;
}

interface Place {
  /** This service's address, and the studio's. */
  here: string;
  studio: string;
}

const isStudio = (request: Request, { studio }: Place) =>
  request.headers.get("Origin") === new URL(studio).origin;

function routeOf(path: string): string | undefined {
  if (["/login", "/callback", "/logout", "/api/repositories"].includes(path)) return path;
  const action = /^\/api\/repositories\/[^/]+\/[^/]+\/(\w+)$/.exec(path)?.[1];
  return action && Object.hasOwn(ACTIONS, action) ? `/api/repositories/{owner}/{name}/${action}` : undefined;
}

async function answer(route: string, request: Request, env: Env, place: Place): Promise<Response> {
  const cookies = new Cookies(request, place);
  const methods = route === "/logout" ? ["POST"] : (ACTIONS[route.split("/")[5]!] ?? ["GET"]);
  if (!methods.includes(request.method)) return new Response(null, { status: 405 });
  if (route === "/login") return login(env, place, cookies);
  if (route === "/callback") return callback(request, env, place, cookies);
  const secret = cookies.read("session");
  if (route === "/logout") {
    if (secret) await (await sessionOf(env, secret)).signOut(secret);
    return new Response(null, { status: 204, headers: { "Set-Cookie": cookies.write("session", "", "Strict", 0) } });
  }
  const headers = new Headers(request.headers);
  headers.delete("Cookie");
  headers.set(SECRET, secret ?? "");
  const session = await sessionOf(env, secret ?? "");
  if (!route.endsWith("/live")) return session.fetch(new Request(request, { headers }));

  // Browsers let any site open a connection, and send our cookie along.
  const isConnecting = request.headers.get("Upgrade") === "websocket";
  if (isConnecting && !isStudio(request, place)) throw forbidden("this request did not come from the studio");
  headers.delete("Upgrade");
  const checked = await session.fetch(new Request(request.url, { headers }));
  if (!checked.ok) return checked;
  const { login: name, room } = await checked.json<{ login: string; room: string }>();
  // Browsers do not tell a page why a connection failed, so the studio also asks without one.
  if (!isConnecting) return new Response(null, { status: 204 });
  const lineage = new URL(request.url).searchParams.get("lineage")!;
  const seat = `http://room/?${new URLSearchParams({ login: name, lineage })}`;
  return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(seat, { headers: { Upgrade: "websocket" } });
}

async function login(env: Env, { here }: Place, cookies: Cookies): Promise<Response> {
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
    throw new Failure(500, "setup", "GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are not set");
  }
  const [state, browser, verifier] = [random(), random(), random()];
  await (await sessionOf(env, state)).begin(state, JSON.stringify({ browser, verifier }), LOGIN_SECONDS);
  const url = new URL("/login/oauth/authorize", gitHubUrl(env));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  url.search = new URLSearchParams({
    client_id: env.GITHUB_CLIENT_ID,
    redirect_uri: `${here}/callback`,
    state,
    code_challenge: base64Url(new Uint8Array(digest)),
    code_challenge_method: "S256",
  }).toString();
  // Lax, because the browser returns from GitHub, which is another site.
  return redirect(url.href, [cookies.write("login", browser, "Lax", LOGIN_SECONDS)]);
}

async function callback(request: Request, env: Env, { here, studio }: Place, cookies: Cookies): Promise<Response> {
  const expired = invalid("this sign-in link has expired. Connect to GitHub again");
  const query = new URL(request.url).searchParams;
  const [browser, state, code] = [cookies.read("login"), query.get("state"), query.get("code")];
  if (!state || !browser) throw expired;
  // Each `state` works once, whether or not it succeeds.
  const started = await (await sessionOf(env, state)).take(state);
  if (started === null) throw expired;
  const known = JSON.parse(started) as { browser: string; verifier: string };
  if (known.browser !== browser) throw expired;
  const clear = cookies.write("login", "", "Lax", 0);
  // The destination is fixed, so this can never send anyone to another site.
  const home = `${studio}/`;
  // Without a code, the person pressed Cancel on GitHub.
  if (!code) return redirect(home, [clear]);
  const { token, lifetime } = await exchangeCode(env, code, known.verifier, `${here}/callback`);
  const secret = random();
  await (await sessionOf(env, secret)).begin(secret, token, lifetime);
  return redirect(home, [clear, cookies.write("session", secret, "Strict", lifetime)]);
}

function redirect(location: string, cookies: string[]) {
  const headers = new Headers({ Location: location });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers });
}

async function sessionOf(env: Env, secret: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`name ${secret}`));
  return env.SESSIONS.get(env.SESSIONS.idFromName(base64Url(new Uint8Array(digest))));
}

class Cookies {
  private readonly isSecure: boolean;
  constructor(
    private readonly request: Request,
    { here }: Place,
  ) {
    this.isSecure = here.startsWith("https://");
  }

  /** `__Host-` makes browsers insist on HTTPS and this exact host. */
  private name(name: string) {
    return `${this.isSecure ? "__Host-" : ""}hypomnema_${name}`;
  }

  write(name: string, value: string, sameSite: "Lax" | "Strict", maxAge: number) {
    const secure = this.isSecure ? "; Secure" : "";
    return `${this.name(name)}=${value}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${maxAge}${secure}`;
  }

  read(name: string): string | undefined {
    const start = `${this.name(name)}=`;
    const pairs = (this.request.headers.get("Cookie") ?? "").split(/;\s*/);
    return pairs.find((pair) => pair.startsWith(start))?.slice(start.length) || undefined;
  }
}

/** 256 random bits, safe in addresses and cookies. */
const random = () => base64Url(crypto.getRandomValues(new Uint8Array(32)));

const base64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
