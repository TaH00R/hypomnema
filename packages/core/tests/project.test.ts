import { beforeAll, expect, test } from "vitest";
import courseJson from "../../../tests/fixtures/projects/course.json?raw";
import expectedJson from "../../../tests/parity/projects.json?raw";
import { editProject as edit, loadCore, type Edit, type Files } from "../src/index";
import { editProject, loadProject } from "../src/wasm/hypomnema_wasm.js";

const course = JSON.parse(courseJson) as { files: Files; edits: Record<string, Edit> };
const expected = JSON.parse(expectedJson) as Record<string, string>;
const files = JSON.stringify(course.files);

beforeAll(loadCore);

test("a project loads the same as in native Rust", () => {
  expect(loadProject(files)).toBe(expected["load"]);
});

test.each(Object.entries(course.edits))("edit %s gives the same files as native Rust", (name, edit) => {
  let result: string;
  try {
    result = editProject(files, JSON.stringify(edit));
  } catch (error) {
    result = (error as Error).message;
  }
  expect(result).toBe(expected[name]);
});

test("a picture keeps its contents when its folder moves", () => {
  const picture = "iVBORw==";
  const all = { ...course.files, "assets/a b.PNG": picture };
  const { layout } = JSON.parse(expected["load"]!) as { layout: Record<string, string> };
  const folders = { content: layout["content"]!, simulations: layout["simulations"]!, assets: "media" };
  const changes = edit(all, { type: "setFolders", ...folders });
  expect(changes).toContainEqual({ path: "assets/a b.PNG", source: null });
  expect(changes).toContainEqual({ path: "media/a b.PNG", source: picture });
});
