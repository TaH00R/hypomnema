import { afterEach, expect, test } from "vitest";
import { fakeGitHub, NEXT, START } from "./fakeGitHub.ts";
import { Browser, startService } from "./service.ts";

let service: Awaited<ReturnType<typeof startService>>;
let gitHub: Awaited<ReturnType<typeof fakeGitHub>>;
afterEach(async () => {
  await service?.stop();
  gitHub.stop();
});

test("the studio and the service share one address", async () => {
  gitHub = await fakeGitHub();
  service = await startService(gitHub.url);
  const browser = new Browser(service.url, service.url);
  expect(await (await browser.get("/")).text()).toContain("<title>studio</title>");
  expect((await browser.signIn()).headers.get("Location")).toBe(`${service.url}/`);
  const body = { branch: "main", expectedHead: START, message: "m", files: [{ path: "a", content: "" }] };
  const path = "/api/repositories/ada/notes/commits";
  expect(await browser.post(path, body)).toEqual([200, { head: NEXT }]);
  expect((await browser.post(path, body, "http://localhost:5173"))[0]).toBe(403);
  expect((await browser.get("/api/repositories")).headers.has("Access-Control-Allow-Origin")).toBe(false);
});

test("cookies are locked down on https", async () => {
  gitHub = await fakeGitHub();
  service = await startService(gitHub.url, { PUBLIC_URL: "https://auth.example.org" });
  const browser = new Browser(service.url);
  const response = await browser.get("/login");
  const [cookie] = response.headers.getSetCookie();
  expect(cookie).toMatch(/^__Host-hypomnema_login=.*; Path=\/; .*; Secure$/);
  const { searchParams } = new URL(response.headers.get("Location")!);
  expect(searchParams.get("redirect_uri")).toBe("https://auth.example.org/callback");
});

test("without credentials it says what is missing", async () => {
  gitHub = await fakeGitHub();
  service = await startService(gitHub.url, { GITHUB_CLIENT_ID: "" });
  const response = await fetch(`${service.url}/login`);
  expect(response.status).toBe(500);
  expect(await response.text()).toContain("GITHUB_CLIENT_ID");
});
