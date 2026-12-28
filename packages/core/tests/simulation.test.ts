import { beforeAll, expect, test } from "vitest";
import expectedJson from "../../../tests/parity/simulations.json?raw";
import { loadCore, runSimulation, type simulation } from "../src/index";
import { runSimulation as rawRun } from "../src/wasm/hypomnema_wasm.js";

const expected = JSON.parse(expectedJson) as Record<string, string>;
const files = import.meta.glob<string>("../../../tests/fixtures/simulations/*.json", {
  query: "?raw",
  import: "default",
  eager: true,
});
const sources = Object.entries(files).map(([path, text]) => [path.split("/").at(-1)!, text] as const);

beforeAll(loadCore);

test("every native result has a browser input", () => {
  expect(sources.map(([name]) => name).sort()).toEqual(Object.keys(expected).sort());
});

test.each(sources)("%s gives the same bits as native Rust", (name, source) => {
  expect(rawRun(source, "{}")).toBe(expected[name]);
});

test("a graph with no practical end is stopped quickly", () => {
  const graph: simulation.Graph = {
    nodes: [
      { id: "one", type: "parameter", value: 1, min: 0, max: 2 },
      {
        id: "loop",
        type: "iteration",
        steps: 4_294_967_295,
        states: [{ id: "n", initial: "one", next: "more" }],
        body: [{ id: "more", type: "expression", expression: "n + 1", inputs: { n: "n" } }],
        record: [],
      },
    ],
  };
  const start = performance.now();
  expect(() => runSimulation(graph)).toThrow("needs more than 10000000 operations");
  const elapsed = performance.now() - start;
  console.log(`stopped after ${elapsed.toFixed(0)} ms`);
  expect(elapsed).toBeLessThan(5_000);
});
