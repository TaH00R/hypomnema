// A static host like GitHub Pages: files from a subfolder, no special headers.
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, normalize } from "node:path";

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm" };
const PREFIX = "/some/folder/";

createServer(async (request, response) => {
  const path = normalize(new URL(request.url, "http://x").pathname);
  try {
    if (!path.startsWith(PREFIX)) throw new Error("outside the site");
    const name = path.slice(PREFIX.length) || "index.html";
    const body = await readFile(new URL(`../dist/${name}`, import.meta.url));
    const type = TYPES[extname(name)] ?? "application/octet-stream";
    response.writeHead(200, { "Content-Type": type }).end(body);
  } catch {
    response.writeHead(404).end();
  }
}).listen(4180, "localhost");
