import type { BlockEdit, Issue, Page, PageParts } from "./generated/schema";
import type { Graph, Output } from "./generated/simulation";
import init, {
  canonicalizePage,
  joinPage as joinPageJson,
  runSimulation as runSimulationJson,
  splitPage as splitPageJson,
  validatePage as validatePageJson,
} from "./wasm/hypomnema_wasm.js";

export type * from "./generated/schema";
export type * as simulation from "./generated/simulation";
export type { JsonValue } from "./generated/serde_json/JsonValue";

let loading: Promise<unknown> | undefined;

/** Loads the WASM core. Await this before calling anything else here. */
export async function loadCore(): Promise<void> {
  loading ??= init().catch((error: unknown) => {
    loading = undefined; // Let a later call retry, for example after a network failure.
    throw error;
  });
  await loading;
}

/** Returns canonical source text, the only form that may be written to a source file. */
export function toCanonicalJson(page: Page | string): string {
  return canonicalizePage(asText(page));
}

/** Parses page source, filling in defaults. Integers beyond 2^53 lose precision here. */
export function parsePage(source: string): Page {
  return JSON.parse(canonicalizePage(source)) as Page;
}

export function validatePage(page: Page | string): Issue[] {
  return JSON.parse(validatePageJson(asText(page))) as Issue[];
}

/** Takes a page apart for editing without parsing blocks in JavaScript. */
export function splitPage(source: string): PageParts {
  return JSON.parse(splitPageJson(source)) as PageParts;
}

/** Puts a page back together and returns canonical source text. */
export function joinPage(page: string, title: string, blocks: BlockEdit[]): string {
  return joinPageJson(page, title, JSON.stringify(blocks));
}

/** Runs a simulation. Throws an `Error` with a readable message if it cannot run. */
export function runSimulation(graph: Graph, parameters: Record<string, number> = {}): Output {
  return JSON.parse(runSimulationJson(JSON.stringify(graph), JSON.stringify(parameters))) as Output;
}

function asText(page: Page | string): string {
  return typeof page === "string" ? page : JSON.stringify(page);
}
