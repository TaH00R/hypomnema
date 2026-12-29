// The example course in the guide's pictures.

type Text = string | { text: string; marks: { type: string; href?: string }[] };
const math = (text: string): Text => ({ text, marks: [{ type: "math" }] });
const bold = (text: string): Text => ({ text, marks: [{ type: "bold" }] });
const link = (text: string, page: string): Text => ({ text, marks: [{ type: "link", href: `page:${page}` }] });
const runs = (parts: Text[]) => parts.map((part) => (typeof part === "string" ? { text: part } : part));

let count = 0;
const block = (type: string, data: object) => ({ id: `b_${++count}`, type, version: 1, data });
const p = (...text: Text[]) => block("paragraph", { text: runs(text) });
const h = (text: string) => block("heading", { level: 2, text: runs([text]) });
const eq = (latex: string) => block("equation", { latex, display: true });
const box = (kind: string, title: string, ...text: Text[]) =>
  block("callout", { kind, ...(title && { title }), text: runs(text) });
const list = (style: string, ...items: Text[][]) =>
  block("list", { style, items: items.map((text) => ({ text: runs(text) })) });

const page = (id: string, title: string, visibility: string, ...blocks: object[]) =>
  JSON.stringify({ schemaVersion: 1, id, slug: id, title, visibility, status: "draft", blocks });
const chapter = (id: string, title: string, children: string[], extra = {}) =>
  JSON.stringify({ schemaVersion: 1, id, title, children, ...extra });

export const TUTORIAL: Record<string, string> = {
  "hypomnema.config.json": JSON.stringify({
    schemaVersion: 1,
    id: "w_guide",
    title: "ML Tutorial",
    children: ["home", "mathematics", "models"],
    site: {
      theme: "modern",
      color: "teal",
      description: "Machine learning from the mathematics up, with every step written out.",
    },
  }),
  "content/home.page.json": page(
    "home",
    "Home",
    "public",
    p("Start with the mathematics to see why things work, or go straight to the models."),
  ),
  "content/mathematics/_module.json": chapter("mathematics", "Mathematics", ["algebra", "probability"], {
    color: "blue",
    description: "The linear algebra and probability that models are built from.",
  }),
  "content/mathematics/algebra/_module.json": chapter("algebra", "Linear algebra", ["vectors", "matrices"], {
    description: "Vectors, matrices and what they do to space.",
  }),
  "content/mathematics/algebra/vectors.page.json": page(
    "vectors",
    "Vectors",
    "public",
    p("A vector ", math("v \\in \\mathbb{R}^n"), " is a list of numbers, and also an arrow in space."),
    h("Length"),
    eq("\\lVert v \\rVert = \\sqrt{v_1^2 + \\cdots + v_n^2}"),
    box(
      "theorem",
      "Cauchy–Schwarz",
      "For all vectors ",
      math("u"),
      " and ",
      math("v"),
      ": ",
      math("|u \\cdot v| \\le \\lVert u \\rVert \\lVert v \\rVert"),
      ".",
    ),
    h("Dot product"),
    p("It measures how far two vectors point the same way. You need it for ", link("linear regression", "linear-regression"), "."),
    block("code", { language: "python", code: "def dot(u, v):\n    return sum(a * b for a, b in zip(u, v))" }),
  ),
  "content/mathematics/algebra/matrices.page.json": page("matrices", "Matrices", "public", p("A matrix moves space.")),
  "content/mathematics/probability.page.json": page("probability", "Probability", "public", p("Belief in numbers.")),
  "content/models/_module.json": chapter("models", "Models", ["supervised"], {
    color: "orange",
    description: "Methods that learn from data, and when to use them.",
  }),
  "content/models/supervised/_module.json": chapter("supervised", "Supervised", ["linear-regression", "ideas"]),
  "content/models/supervised/linear-regression.page.json": page(
    "linear-regression",
    "Linear regression",
    "public",
    p("Predict a number with a straight line: ", math("\\hat y = wx + b"), "."),
    list("number", [bold("Collect"), " pairs of inputs and answers"], [bold("Measure"), " the error"], [bold("Improve"), " the line"]),
    block("table", {
      header: true,
      align: [null, "right"],
      rows: [
        ["Model", "Error"],
        ["Mean", "4.10"],
        ["Line", "0.82"],
      ].map((row) => row.map((cell) => runs([cell]))),
    }),
    box("tip", "", "Plot your data first."),
  ),
  "content/models/supervised/ideas.page.json": page("ideas", "Ideas for later", "private", p("Not ready yet.")),
};
