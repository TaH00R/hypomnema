import { beforeAll, describe, expect, test } from "vitest";
import expectedJson from "../../../tests/parity/expected.json?raw";
import { loadCore, parsePage, toCanonicalJson, validatePage } from "../src/index";
import { validatePage as rawIssues } from "../src/wasm/hypomnema_wasm.js";

type Expected = { canonical: string; issues: string } | { error: string };

const expected = JSON.parse(expectedJson) as Record<string, Expected>;
const files = import.meta.glob<string>(
  ["../../../tests/fixtures/pages/*.json", "../../../tests/parity/inputs/*.json"],
  { query: "?raw", import: "default", eager: true },
);
const sources = Object.entries(files).map(
  ([path, source]) => [path.replace("../../../tests/", ""), source] as const,
);

beforeAll(loadCore);

test("every native result has a browser input", () => {
  expect(sources.map(([name]) => name).sort()).toEqual(Object.keys(expected).sort());
});

describe("browser output is byte-identical to native Rust", () => {
  test.each(sources)("%s", (name, source) => {
    const want = expected[name]!;
    if ("error" in want) {
      expect(() => toCanonicalJson(source)).toThrow(want.error);
      expect(() => validatePage(source)).toThrow(want.error);
    } else {
      expect(toCanonicalJson(source)).toBe(want.canonical);
      expect(rawIssues(source)).toBe(want.issues);
    }
  });
});

test("editing through JavaScript objects does not change the source", () => {
  for (const [name, source] of sources) {
    if (!name.startsWith("fixtures/")) continue;
    expect(toCanonicalJson(parsePage(source))).toBe(source);
  }
});

test("numbers survive repeated trips between JavaScript and Rust", () => {
  // Random bit patterns cover every magnitude; the generator is seeded so failures repeat.
  let state = 0x9e3779b9;
  const next = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return state >>> 0;
  };
  const view = new DataView(new ArrayBuffer(8));
  const numbers: number[] = [];
  while (numbers.length < 20_000) {
    view.setUint32(0, next());
    view.setUint32(4, next());
    const bits = view.getFloat64(0);
    if (Number.isFinite(bits)) numbers.push(bits);
    numbers.push(next() / 2 ** 32, Math.round((next() / 2 ** 32) * 2 ** 70));
  }
  const page = { ...parsePage(files["../../../tests/parity/inputs/defaults.json"]!), numbers };
  const first = toCanonicalJson(page);
  const back = parsePage(first);
  expect(back["numbers"]).toEqual(numbers);
  expect(toCanonicalJson(back)).toBe(first);
});
