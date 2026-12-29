import type { simulation } from "@hypomnema/core";

// Draws simulations as text, so that the website's pages have a picture without JavaScript.
// The studio and the website's player then make the same picture live.

type Drawing = simulation.Drawing;
type Formula = simulation.Formula;

/** What a `simulation` block holds. */
export interface Simulation {
  title?: string;
  /** What it shows, and what it leaves out. */
  note?: string;
  controls: simulation.Control[];
  function?: string;
  curves?: Formula[];
  from?: number;
  to?: number;
  steps?: { count: number; values: simulation.Changing[]; results?: Formula[]; point?: simulation.Point };
}

export type Settings = Record<string, number>;
export type RunScene = (
  scene: Simulation,
  settings: Settings,
) => { drawing: Drawing } | { error: simulation.SceneError };

/** Added, but nothing chosen yet. */
export const isEmpty = ({ controls, curves, steps }: Simulation) =>
  controls.length === 0 && !curves?.length && !steps;

type Fields = Record<string, unknown>;
const isObject = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isList = (value: unknown, texts: string[], numbers: string[] = []) =>
  Array.isArray(value) &&
  value.every(
    (item) =>
      isObject(item) &&
      texts.every((field) => typeof item[field] === "string") &&
      numbers.every((field) => typeof item[field] === "number"),
  );
const isOptional = (value: unknown, kind: string) => value === undefined || typeof value === kind;

/** Returns `undefined` if this version cannot show it. The same rules as in Rust. */
export function readSimulation(data: unknown): Simulation | undefined {
  if (!isObject(data) || !isList(data["controls"], ["name", "label"], ["value", "min", "max"])) return undefined;
  if (!["title", "note", "function"].every((field) => isOptional(data[field], "string"))) return undefined;
  const { curves, from, to, steps } = data;
  if (curves !== undefined) {
    if (!isList(curves, ["label", "formula"])) return undefined;
    if (typeof from !== "number" || typeof to !== "number") return undefined;
  }
  if (steps !== undefined) {
    if (!isObject(steps) || !Number.isSafeInteger(steps["count"])) return undefined;
    if (!isList(steps["values"], ["name", "start", "next"])) return undefined;
    if (steps["results"] !== undefined && !isList(steps["results"], ["label", "formula"])) return undefined;
    if (steps["point"] !== undefined && !isList([steps["point"]], ["x", "y"])) return undefined;
  }
  return data as unknown as Simulation;
}

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (text: string) => text.replace(/[&<>"']/g, (char) => ESCAPES[char]!);

/** Short, and with a real minus sign. */
export const showNumber = (value: number) => String(Number(value.toPrecision(4))).replace("-", "−");

interface Line {
  label: string;
  points: (readonly [x: number, y: number | null])[];
}

interface Plot {
  lines: Line[];
  /** Dots in the order of the steps. */
  path: (readonly [number, number])[];
  x: [number, number];
  y: [number, number];
  xLabel: string;
  yLabel: string;
}

/** The range of values, without the far ends of curves such as `1/x`, but with all of `dots`. */
function rangeOf(values: number[], isTrimmed: boolean, dots: number[] = []): [number, number] {
  if (values.length === 0) return [0, 1];
  const sorted = values.toSorted((a, b) => a - b);
  let [low, high] = [sorted[0]!, sorted.at(-1)!];
  if (isTrimmed) {
    const at = (part: number) => sorted[Math.round(part * (sorted.length - 1))]!;
    const [p5, p95] = [at(0.05), at(0.95)];
    const usual = p95 - p5;
    if (usual > 0) {
      low = Math.max(low, p5 - usual);
      high = Math.min(high, p95 + usual);
    }
  }
  low = Math.min(low, ...dots);
  high = Math.max(high, ...dots);
  if (low === high) return [low - 1, high + 1];
  const space = (high - low) * 0.05;
  return Number.isFinite(space) ? [low - space, high + space] : [low, high];
}

/** Round numbers inside a range. */
function ticks([low, high]: [number, number], count: number): number[] {
  const rough = (high - low) / count;
  if (!Number.isFinite(rough) || rough <= 0) return [low, high];
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((n) => n * power).find((n) => n >= rough)!;
  const all: number[] = [];
  for (let i = Math.ceil(low / step); i * step <= high && all.length < 20; i++) all.push(i * step);
  return all;
}

function plotsOf(scene: Simulation, drawing: Drawing, shown: number): Plot[] {
  const plots: Plot[] = [];
  const curves = scene.curves ?? [];
  const path = drawing.path.slice(0, shown + 1);
  if (curves.length > 0 || drawing.path.length > 0) {
    const lines = curves.map(({ label }, index) => ({
      label,
      points: drawing.x.map((x, i) => [x, drawing.curves[index]![i]!] as const),
    }));
    const values = drawing.curves.flat().filter((value) => value !== null);
    const hasCurves = curves.length > 0;
    // Steps that run away sideways must not flatten the curves.
    const beside = drawing.path.filter(([x]) => x >= scene.from! && x <= scene.to!).map(([, y]) => y);
    plots.push({
      lines,
      path,
      x: hasCurves ? [scene.from!, scene.to!] : rangeOf(drawing.path.map(([x]) => x), false),
      y: hasCurves ? rangeOf(values, true, beside) : rangeOf(drawing.path.map(([, y]) => y), false),
      xLabel: scene.steps?.point && !hasCurves ? scene.steps.point.x : "x",
      yLabel: scene.steps?.point && !hasCurves ? scene.steps.point.y : "",
    });
  }
  const results = scene.steps?.results ?? [];
  if (results.length > 0 && scene.steps) {
    plots.push({
      lines: results.map(({ label }, index) => ({
        label,
        points: drawing.results[index]!.slice(0, shown + 1).map((y, step) => [step, y] as const),
      })),
      path: [],
      x: [0, scene.steps.count],
      y: rangeOf(drawing.results.flat(), false),
      xLabel: "Step",
      yLabel: "",
    });
  }
  return plots;
}

const HEIGHT = 300;
const EDGE = { left: 58, right: 14, top: 12, bottom: 40 };

const scaleX = ({ x: [from, to] }: Plot, width: number) => (x: number) =>
  EDGE.left + ((x - from) / (to - from)) * (width - EDGE.left - EDGE.right);

function drawPlot(plot: Plot, width: number, id: string, name: string): string {
  const x = scaleX(plot, width);
  const bottom = HEIGHT - EDGE.bottom;
  const [low, high] = plot.y;
  const y = (value: number) => bottom - ((value - low) / (high - low)) * (bottom - EDGE.top);
  const n = (value: number) => value.toFixed(1);
  const grid = ticks(plot.y, 5).map(
    (tick) =>
      `<line class="grid" x1="${EDGE.left}" x2="${width - EDGE.right}" y1="${n(y(tick))}" y2="${n(y(tick))}"/>` +
      `<text x="${EDGE.left - 8}" y="${n(y(tick) + 4)}" text-anchor="end">${showNumber(tick)}</text>`,
  );
  const marks = ticks(plot.x, Math.max(3, Math.floor(width / 90)))
    .filter((tick) => plot.xLabel !== "Step" || Number.isInteger(tick))
    .map((tick) => `<text x="${n(x(tick))}" y="${bottom + 18}" text-anchor="middle">${showNumber(tick)}</text>`);
  // Far outside, so that steep lines still leave in the right direction.
  const clamp = (value: number) => Math.min(Math.max(value, low - (high - low)), high + (high - low));
  const lines = plot.lines.map(({ points }, index) => {
    let d = "";
    let last: number | null = null;
    for (const [at, value] of points) {
      const now = value === null ? null : clamp(value);
      // From above to below in one move: the curve has a gap there, like `1/x`.
      const jumps = last !== null && now !== null && Math.abs(now - last) > 2 * (high - low);
      if (now !== null) d += `${last === null || jumps ? "M" : "L"}${n(x(at))} ${n(y(now))}`;
      last = now;
    }
    return `<path class="line s${index + 1}" d="${d}"/>`;
  });
  const isInside = ([at, value]: readonly [number, number]) =>
    at >= plot.x[0] && at <= plot.x[1] && value >= low && value <= high;
  const trail = plot.path.map(([at, value]) => {
    const clampedX = Math.min(Math.max(x(at), -width), 2 * width);
    return `${n(clampedX)},${n(y(clamp(value)))}`;
  });
  const steps =
    plot.path.length > 0
      ? `<polyline class="trail" points="${trail.join(" ")}"/>` +
        plot.path
          .filter(isInside)
          .map(([at, value]) => `<circle class="dot" cx="${n(x(at))}" cy="${n(y(value))}" r="4"/>`)
          .join("")
      : "";
  const last = plot.path.at(-1);
  const end = last && isInside(last) ? `<circle class="end" cx="${n(x(last[0]))}" cy="${n(y(last[1]))}" r="6"/>` : "";
  return (
    `<svg viewBox="0 0 ${width} ${HEIGHT}" role="img" aria-label="${escape(name)}">` +
    `<clipPath id="${id}"><rect x="${EDGE.left}" y="${EDGE.top}" width="${width - EDGE.left - EDGE.right}" height="${bottom - EDGE.top}"/></clipPath>` +
    grid.join("") +
    (plot.yLabel ? `<text x="${EDGE.left + 6}" y="${EDGE.top + 10}">${escape(plot.yLabel)}</text>` : "") +
    `<line class="axis" x1="${EDGE.left}" x2="${width - EDGE.right}" y1="${bottom}" y2="${bottom}"/>` +
    marks.join("") +
    `<text x="${n((EDGE.left + width - EDGE.right) / 2)}" y="${HEIGHT - 4}" text-anchor="middle">${escape(plot.xLabel)}</text>` +
    `<g clip-path="url(#${id})">${lines.join("")}${steps}${end}</g>` +
    `<line class="cross" y1="${EDGE.top}" y2="${bottom}" visibility="hidden"/></svg>`
  );
}

function legend({ lines, path }: Plot): string {
  const key = (style: string, label: string) =>
    `<li><svg viewBox="0 0 24 10" aria-hidden="true">${style}</svg>${escape(label)}</li>`;
  const keys = lines.map(({ label }, i) => key(`<path class="line s${i + 1}" d="M0 5H24"/>`, label));
  if (path.length > 0) keys.push(key('<circle class="dot" cx="12" cy="5" r="4"/>', "Steps"));
  return `<ul class="sim-legend">${keys.join("")}</ul>`;
}

/** Some of the numbers, for people who cannot see the picture or want exact values. */
function table({ lines, path, xLabel, yLabel }: Plot): string {
  const length = Math.max(path.length, ...lines.map(({ points }) => points.length));
  const every = Math.max(1, Math.ceil((length - 1) / 12));
  const rows: string[] = [];
  const hasCurves = lines.length > 0;
  for (let i = 0; i < length; i += every) {
    const cells = hasCurves
      ? [lines[0]!.points[i]![0], ...lines.map(({ points }) => points[i]?.[1] ?? null)]
      : path[i]!;
    rows.push(`<tr>${cells.map((cell) => `<td>${cell === null ? "–" : showNumber(cell)}</td>`).join("")}</tr>`);
  }
  const names = [xLabel, ...(hasCurves ? lines.map(({ label }) => label) : [yLabel])];
  const head = names.map((name) => `<th scope="col">${escape(name)}</th>`).join("");
  return `<div class="hyp-table" tabindex="0"><table><thead><tr>${head}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
}

/** What the picture says in words. */
function readout(scene: Simulation, drawing: Drawing, shown: number): string {
  const { steps } = scene;
  if (!steps) return "";
  const last = Math.min(shown, Math.max(drawing.results[0]?.length ?? 0, drawing.path.length) - 1);
  if (last < 0) return "";
  const results = (steps.results ?? []).map(
    ({ label }, index) => `${label} ${showNumber(drawing.results[index]![last]!)}`,
  );
  const point = drawing.path[last];
  if (point && steps.point && results.length === 0) results.push(`${steps.point.y} = ${showNumber(point[1])}`);
  if (point && steps.point) results.unshift(`${steps.point.x} = ${showNumber(point[0])}`);
  const after = last === 0 ? "At the start" : `After ${last} ${last === 1 ? "step" : "steps"}`;
  const text = results.length > 0 ? `${after}: ${results.join(", ")}.` : "";
  const isOver = drawing.stopped !== null && last === drawing.stopped - 1;
  return `<p>${escape(text)}${isOver ? " Then the numbers grow without limit or are not defined." : ""}</p>`;
}

function output(scene: Simulation, drawing: Drawing, shown: number, width: number, id: string) {
  const plots = plotsOf(scene, drawing, shown);
  // It is used inside `url(#…)`, and imported pages can have any ID.
  const clip = id.replace(/[^\w-]/g, "_");
  const name = scene.title?.trim() || "Simulation";
  const pictures = plots.map(
    (plot, index) => legend(plot) + drawPlot(plot, width, `${clip}-clip${index}`, `${name}, chart ${index + 1}`),
  );
  const html =
    pictures.map((picture) => `<div class="sim-plot">${picture}<p class="sim-tip" hidden></p></div>`).join("") +
    readout(scene, drawing, shown);
  return { html, plots };
}

/**
 * The inside of a simulation's `<figure>`. The text is escaped, so it can be used as HTML.
 * Without JavaScript it shows the author's values.
 */
export function simulationHtml(scene: Simulation, run: RunScene, id: string): string {
  const result = run(scene, {});
  const title = scene.title?.trim();
  const head = title ? `<figcaption>${escape(title)}</figcaption>` : "";
  const note = scene.note?.trim() ? `<p class="sim-note">${escape(scene.note)}</p>` : "";
  if ("error" in result) {
    return `${head}<div class="sim-controls"></div><div class="sim-output"><p>This simulation has a mistake and cannot run.</p></div>${note}`;
  }
  const { drawing } = result;
  const values = scene.controls.map(({ label, value }) => `<p>${escape(label)}: ${showNumber(value)}</p>`);
  const { html, plots } = output(scene, drawing, scene.steps?.count ?? 0, 640, id);
  const tables = plots.map(table).join("");
  return (
    `${head}<div class="sim-controls">${values.join("")}</div><div class="sim-output">${html}</div>` +
    `<details class="sim-numbers"><summary>Numbers</summary><div>${tables}</div></details>${note}`
  );
}

/** A step that gives about a hundred positions at round numbers. */
function stepOf({ min, max }: simulation.Control): number {
  return 10 ** Math.floor(Math.log10((max - min) / 50));
}

/**
 * Makes a figure with `simulationHtml` inside live. `data-simulation` holds its source.
 * Returns a function that ends it.
 */
export function mountSimulation(figure: HTMLElement, run: RunScene): () => void {
  const scene = readSimulation(JSON.parse(figure.dataset["simulation"] ?? "null"));
  const controls = figure.querySelector<HTMLElement>(".sim-controls");
  const screen = figure.querySelector<HTMLElement>(".sim-output");
  if (!scene || !controls || !screen || "error" in run(scene, {})) return () => {};
  // Not the global one: the studio's preview is in a frame.
  const { ownerDocument: page } = figure;
  const settings: Settings = Object.fromEntries(scene.controls.map(({ name, value }) => [name, value]));
  const count = scene.steps?.count ?? 0;
  let shown = count;
  let plots: Plot[] = [];
  let width = 0;

  const draw = () => {
    const result = run(scene, settings);
    if ("error" in result) return;
    const drawn = output(scene, result.drawing, shown, width || 640, figure.id || "sim");
    plots = drawn.plots;
    screen.innerHTML = drawn.html;
    const numbers = figure.querySelector(".sim-numbers > div");
    if (numbers) numbers.innerHTML = plots.map(table).join("");
  };

  const slider = (label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void) => {
    const row = page.createElement("label");
    const name = page.createElement("span");
    const input = page.createElement("input");
    const value = page.createElement("span");
    // Screen readers get it from the slider itself.
    value.setAttribute("aria-hidden", "true");
    name.textContent = label;
    // `any` keeps values between the steps, which an author may have chosen.
    Object.assign(input, { type: "range", min: String(min), max: String(max), step: "any" });
    const show = () => {
      input.value = String(get());
      value.textContent = showNumber(get());
      input.setAttribute("aria-valuetext", showNumber(get()));
    };
    const change = (wanted: number) => {
      const digits = Math.max(0, Math.ceil(-Math.log10(step)) + 1);
      set(Math.min(max, Math.max(min, Number(wanted.toFixed(Math.min(digits, 100))))));
      show();
      draw();
    };
    input.addEventListener("input", () => change(min + Math.round((Number(input.value) - min) / step) * step));
    input.addEventListener("keydown", (event) => {
      const sign = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[event.key];
      if (!sign) return;
      event.preventDefault();
      change(get() + sign * step);
    });
    show();
    row.append(name, input, value);
    return { row, show };
  };

  const rows = scene.controls.map((control) =>
    slider(control.label, control.min, control.max, stepOf(control), () => settings[control.name]!, (value) => {
      settings[control.name] = value;
    }),
  );
  const buttons = page.createElement("div");
  const button = (text: string, action: () => void) => {
    const element = page.createElement("button");
    Object.assign(element, { type: "button", textContent: text });
    element.addEventListener("click", action);
    buttons.append(element);
    return element;
  };
  let timer: number | undefined;
  let play: HTMLButtonElement | undefined;
  const stop = () => {
    clearInterval(timer);
    timer = undefined;
    if (play) play.textContent = "Play steps";
  };
  if (count > 0) {
    const steps = slider("Steps shown", 0, count, 1, () => shown, (value) => void (shown = value));
    // Moving it by hand ends the animation.
    steps.row.addEventListener("pointerdown", stop);
    rows.push(steps);
    play = button("Play steps", () => {
      if (timer !== undefined) return stop();
      if (shown >= count) shown = 0;
      play!.textContent = "Pause";
      const next = () => {
        if (!figure.isConnected || shown >= count) return stop();
        shown += Math.max(1, Math.round(count / 100));
        shown = Math.min(shown, count);
        steps.show();
        draw();
      };
      steps.show();
      draw();
      timer = setInterval(next, Math.min(400, Math.max(60, 5000 / count))) as unknown as number;
    });
  }
  button("Reset", () => {
    stop();
    for (const { name, value } of scene.controls) settings[name] = value;
    shown = count;
    for (const row of rows) row.show();
    draw();
  });
  buttons.className = "sim-buttons";
  controls.replaceChildren(...rows.map(({ row }) => row), buttons);

  const onMove = (event: PointerEvent) => {
    const box = (event.target as Element).closest?.(".sim-plot");
    const index = [...screen.children].indexOf(box!);
    const svg = box?.querySelector<SVGSVGElement>(":scope > svg");
    const plot = plots[index];
    onLeave();
    if (!svg || !plot || plot.lines.length === 0) return;
    const { left, width: size } = svg.getBoundingClientRect();
    const x = scaleX(plot, width || 640);
    const at = ((event.clientX - left) / size) * (width || 640);
    const { points } = plot.lines[0]!;
    if (points.length === 0) return;
    const nearest = points.reduce((best, [value], i) =>
      Math.abs(x(value) - at) < Math.abs(x(points[best]![0]) - at) ? i : best, 0);
    const value = points[nearest]![0];
    const cross = svg.querySelector(".cross")!;
    cross.setAttribute("x1", String(x(value)));
    cross.setAttribute("x2", String(x(value)));
    cross.setAttribute("visibility", "visible");
    const tip = box!.querySelector<HTMLElement>(".sim-tip")!;
    const parts = plot.lines.map(({ label, points }) => {
      const y = points[nearest]![1];
      return `${label} ${y === null ? "–" : showNumber(y)}`;
    });
    tip.textContent = `${plot.xLabel} ${showNumber(value)}: ${parts.join(", ")}`;
    tip.hidden = false;
  };
  const onLeave = () => {
    for (const tip of screen.querySelectorAll<HTMLElement>(".sim-tip")) tip.hidden = true;
    for (const cross of screen.querySelectorAll(".cross")) cross.setAttribute("visibility", "hidden");
  };
  screen.addEventListener("pointermove", onMove);
  screen.addEventListener("pointerleave", onLeave);

  const watch = new ResizeObserver(([entry]) => {
    const now = Math.round(Math.min(720, Math.max(280, entry!.contentRect.width)));
    if (now === width) return;
    width = now;
    // Drawing changes the height, which must not happen while the browser measures.
    requestAnimationFrame(draw);
  });
  watch.observe(screen);
  draw();
  return () => {
    stop();
    watch.disconnect();
    screen.removeEventListener("pointermove", onMove);
    screen.removeEventListener("pointerleave", onLeave);
  };
}
