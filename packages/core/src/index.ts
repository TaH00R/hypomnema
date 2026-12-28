import type { Issue, Page } from "./generated/schema";
import init, { canonicalizePage, validatePage as validatePageJson } from "./wasm/hypomnema_wasm.js";

export type * from "./generated/schema";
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

function asText(page: Page | string): string {
  return typeof page === "string" ? page : JSON.stringify(page);
}
