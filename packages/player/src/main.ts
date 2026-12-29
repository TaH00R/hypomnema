// Runs on published websites. Turns the pictures of simulations into live ones.
import { mountSimulation, type RunScene } from "@hypomnema/renderer/simulation";
import { initSync, runScene } from "./wasm/hypomnema_player.js";
import wasm from "./wasm/hypomnema_player_bg.wasm?url&inline";

// Not `fetch`, which the website's security policy forbids.
const bytes = Uint8Array.from(atob(wasm.slice(wasm.indexOf(",") + 1)), (c) => c.charCodeAt(0));
initSync({ module: bytes });

const run: RunScene = (scene, settings) =>
  JSON.parse(runScene(JSON.stringify(scene), JSON.stringify(settings)));

for (const figure of document.querySelectorAll<HTMLElement>("[data-simulation]")) {
  mountSimulation(figure, run);
}
