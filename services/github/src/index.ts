// Connects the studio to GitHub, on Cloudflare (D28).
//
// The browser only ever holds a random session cookie. The app secret and GitHub tokens never
// reach it, and are never logged. See D13 in `docs/DECISIONS.md` and rows 13 to 15 of
// `docs/THREAT_MODEL.md`.

import { Failure, forbidden, invalid } from "./error.ts";
import { handOver } from "./app.ts";
import { exchangeCode, gitHubUrl, type Env as Settings } from "./github.ts";
import { readClaim } from "./input.ts";
import { Room } from "./room.ts";
import { SECRET, Session } from "./session.ts";

export { Room, Session };

interface Env extends Settings {
  SESSIONS: DurableObjectNamespace<Session>;
  ROOMS: DurableObjectNamespace<Room>;
}

const LOGIN_SECONDS = 10 * 60;
/** Where the desktop and mobile apps show the studio, on macOS, iOS and Linux, and on Windows and Android. */
const APPS = ["tauri://localhost", "http://tauri.localhost"];
/** The name of our kind of connection. An app sends its secret after it, because it can send no headers. */
const PROTOCOL = "hypomnema";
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
    else if (method !== "GET" && !isStudio(request, place) && !isApp(request)) throw forbidden("this request did not come from the studio");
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
  if (isApp(request)) {
    // Without cookies: an app sends its secret itself, so nothing is sent for it by accident.
    headers.set("Access-Control-Allow-Origin", request.headers.get("Origin")!);
    headers.set("Access-Control-Allow-Headers", "authorization, content-type");
    headers.set("Access-Control-Allow-Methods", "GET, POST");
    headers.append("Vary", "Origin");
  } else if (place.studio !== place.here) {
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

const isApp = (request: Request) => APPS.includes(request.headers.get("Origin") ?? "");

/** An app keeps its secret itself, because the sign-in happens in another browser. */
function secretOf(request: Request, cookies: Cookies): string | undefined {
  if (!isApp(request)) return cookies.read("session");
  const [protocol, secret] = (request.headers.get("Sec-WebSocket-Protocol") ?? "").split(/,\s*/);
  if (protocol === PROTOCOL && secret) return secret;
  return /^Bearer ([\w-]+)$/.exec(request.headers.get("Authorization") ?? "")?.[1];
}

function routeOf(path: string): string | undefined {
  if (["/login", "/callback", "/logout", "/session", "/api/repositories"].includes(path)) return path;
  const action = /^\/api\/repositories\/[^/]+\/[^/]+\/(\w+)$/.exec(path)?.[1];
  return action && Object.hasOwn(ACTIONS, action) ? `/api/repositories/{owner}/{name}/${action}` : undefined;
}

async function answer(route: string, request: Request, env: Env, place: Place): Promise<Response> {
  const cookies = new Cookies(request, place);
  const methods = route === "/logout" || route === "/session" ? ["POST"] : (ACTIONS[route.split("/")[5]!] ?? ["GET"]);
  if (!methods.includes(request.method)) return new Response(null, { status: 405 });
  if (route === "/login") return login(request, env, place, cookies);
  if (route === "/callback") return callback(request, env, place, cookies);
  if (route === "/session") {
    // The code came through the person's browser. Only the app that began has what belongs to it.
    const { code, verifier } = await readClaim(request);
    const waiting = await (await sessionOf(env, code)).take(code);
    if (waiting === null) throw expired();
    const { challenge, ...session } = JSON.parse(waiting) as Waiting;
    if ((await challengeOf(verifier)) !== challenge) throw expired();
    return Response.json(session);
  }
  const secret = secretOf(request, cookies);
  if (route === "/logout") {
    if (secret) await (await sessionOf(env, secret)).signOut(secret);
    return new Response(null, { status: 204, headers: { "Set-Cookie": cookies.write("session", "", "Strict", 0) } });
  }
  const headers = new Headers(request.headers);
  headers.delete("Cookie");
  headers.delete("Authorization");
  headers.delete("Sec-WebSocket-Protocol");
  headers.set(SECRET, secret ?? "");
  const session = await sessionOf(env, secret ?? "");
  if (!route.endsWith("/live")) return session.fetch(new Request(request, { headers }));

  // Browsers let any site open a connection, and send our cookie along.
  const isConnecting = request.headers.get("Upgrade") === "websocket";
  if (isConnecting && !isStudio(request, place) && !isApp(request)) throw forbidden("this request did not come from the studio");
  headers.delete("Upgrade");
  const checked = await session.fetch(new Request(request.url, { headers }));
  if (!checked.ok) return checked;
  const { login: name, room } = await checked.json<{ login: string; room: string }>();
  // Browsers do not tell a page why a connection failed, so the studio also asks without one.
  if (!isConnecting) return new Response(null, { status: 204 });
  const lineage = new URL(request.url).searchParams.get("lineage")!;
  const seat = `http://room/?${new URLSearchParams({ login: name, lineage })}`;
  const joined = await env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(seat, { headers: { Upgrade: "websocket" } });
  if (!joined.webSocket || !isApp(request)) return joined;
  return new Response(null, { status: 101, webSocket: joined.webSocket, headers: { "Sec-WebSocket-Protocol": PROTOCOL } });
}

const expired = () => invalid("this sign-in link has expired. Connect to GitHub again");

/** A sign-in that an app still has to fetch. */
interface Waiting {
  challenge: string;
  secret: string;
  /** In seconds. */
  lifetime: number;
}
interface Started {
  browser: string;
  verifier: string;
  /** The hash of what only the app that began this knows. */
  app: string | null;
}

async function login(request: Request, env: Env, { here }: Place, cookies: Cookies): Promise<Response> {
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
    throw new Failure(500, "setup", "GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are not set");
  }
  const app = new URL(request.url).searchParams.get("app");
  if (app !== null && !/^[\w-]{43}$/.test(app)) throw invalid("that is not a sign-in from an app");
  const [state, browser, verifier] = [random(), random(), random()];
  await (await sessionOf(env, state)).begin(state, JSON.stringify({ browser, verifier, app } satisfies Started), LOGIN_SECONDS);
  const url = new URL("/login/oauth/authorize", gitHubUrl(env));
  url.search = new URLSearchParams({
    client_id: env.GITHUB_CLIENT_ID,
    redirect_uri: `${here}/callback`,
    state,
    code_challenge: await challengeOf(verifier),
    code_challenge_method: "S256",
  }).toString();
  // Lax, because the browser returns from GitHub, which is another site.
  return redirect(url.href, [cookies.write("login", browser, "Lax", LOGIN_SECONDS)]);
}

async function callback(request: Request, env: Env, { here, studio }: Place, cookies: Cookies): Promise<Response> {
  const query = new URL(request.url).searchParams;
  const [browser, state, code] = [cookies.read("login"), query.get("state"), query.get("code")];
  if (!state || !browser) throw expired();
  // Each `state` works once, whether or not it succeeds.
  const started = await (await sessionOf(env, state)).take(state);
  if (started === null) throw expired();
  const known = JSON.parse(started) as Started;
  if (known.browser !== browser) throw expired();
  const clear = cookies.write("login", "", "Lax", 0);
  // The destination is fixed, so this can never send anyone to another site.
  const home = `${studio}/`;
  // Without a code, the person pressed Cancel on GitHub.
  if (!code) return known.app ? handOver(null, clear) : redirect(home, [clear]);
  const { token, lifetime } = await exchangeCode(env, code, known.verifier, `${here}/callback`);
  const secret = random();
  await (await sessionOf(env, secret)).begin(secret, token, lifetime);
  if (known.app) {
    const once = random();
    const waiting: Waiting = { challenge: known.app, secret, lifetime };
    await (await sessionOf(env, once)).begin(once, JSON.stringify(waiting), LOGIN_SECONDS);
    return handOver(once, clear);
  }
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

const challengeOf = async (verifier: string) =>
  base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));

const base64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
