// Builds the studio for the apps into `dist`. HYPOMNEMA_SERVICE is the address of the GitHub
// service that the apps connect to; without it they have no GitHub features.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const env = { ...process.env, NATIVE: "1", BROKER_URL: process.env.HYPOMNEMA_SERVICE ?? "" };
const pnpm = (...args) =>
  execFileSync("pnpm", args, { cwd: root, env, stdio: "inherit", shell: process.platform === "win32" });
pnpm("--filter", "@hypomnema/renderer", "build");
pnpm("--filter", "@hypomnema/studio-web", "build", "--outDir", "../studio-native/dist", "--emptyOutDir");
