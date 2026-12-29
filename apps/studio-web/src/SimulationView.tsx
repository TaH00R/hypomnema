import { runScene } from "@hypomnema/core";
import { isEmpty, mountSimulation, simulationHtml, type Simulation } from "@hypomnema/renderer/simulation";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { Plus, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { TEMPLATES } from "./simulations";

/** Changes a copy. */
type Edit = (change: (scene: Simulation) => void) => void;

export function SimulationView({ node, editor, updateAttributes }: NodeViewProps) {
  const scene = node.attrs["scene"] as Simulation;
  const edit: Edit = (change) => {
    const next = structuredClone(scene);
    change(next);
    updateAttributes({ scene: next });
  };
  return (
    <NodeViewWrapper className="block simulation" contentEditable={false}>
      {isEmpty(scene) ? (
        <div role="group" aria-label="Choose a simulation" className="templates">
          <p>Start from one of these. You can change everything in it.</p>
          {TEMPLATES.map(({ name, about, scene }) => (
            <button key={name} disabled={!editor.isEditable} onClick={() => updateAttributes({ scene })}>
              <strong>{name}</strong> {about}
            </button>
          ))}
        </div>
      ) : (
        <Loaded scene={scene} edit={edit} readOnly={!editor.isEditable} />
      )}
    </NodeViewWrapper>
  );
}

function Loaded({ scene, edit, readOnly }: { scene: Simulation; edit: Edit; readOnly: boolean }) {
  const error = useMemo(() => {
    const result = runScene(scene, {});
    return "error" in result ? result.error : undefined;
  }, [scene]);
  return (
    <>
      {error ? (
        <p role="alert" className="error">
          The simulation cannot run: {error.message}.
        </p>
      ) : (
        <Live scene={scene} />
      )}
      {!readOnly && (
        <details className="scene">
          <summary>Change this simulation</summary>
          <Form scene={scene} edit={edit} wrong={error?.place} />
        </details>
      )}
    </>
  );
}

function Live({ scene }: { scene: Simulation }) {
  const figure = useRef<HTMLElement>(null);
  const id = useId();
  useEffect(() => {
    const element = figure.current!;
    element.innerHTML = simulationHtml(scene, runScene, id);
    element.dataset["simulation"] = JSON.stringify(scene);
    return mountSimulation(element, runScene);
  }, [scene, id]);
  return <figure ref={figure} id={id} className="hyp-simulation" />;
}

/** Names for new sliders and numbers. `e`, `f` and `x` have a meaning already. */
const NAMES = [..."abcdghkmnpqrstuvw"];

function Form({ scene, edit, wrong }: { scene: Simulation; edit: Edit; wrong: string | undefined }) {
  const { controls, curves = [], steps } = scene;
  const newName = () => {
    const used = [...controls, ...(steps?.values ?? [])].map(({ name }) => name);
    return NAMES.find((name) => !used.includes(name)) ?? "";
  };
  const text = (place: string, label: string, value: string, set: (scene: Simulation, value: string) => void) => (
    <label key={place}>
      {label}
      <input
        spellCheck={false}
        aria-invalid={wrong === place}
        value={value}
        onChange={({ target }) => edit((scene) => set(scene, target.value))}
      />
    </label>
  );
  const number = (place: string, label: string, value: number, set: (scene: Simulation, value: number) => void) => (
    <NumberField
      key={place}
      label={label}
      value={value}
      wrong={wrong === place}
      onChange={(value) => edit((scene) => set(scene, value))}
    />
  );
  const row = (key: string, name: string, remove: (scene: Simulation) => void, fields: ReactNode) => (
    <div key={key} role="group" aria-label={name} className="row">
      {fields}
      <button className="quiet icon" aria-label={`Remove ${name}`} title="Remove" onClick={() => edit(remove)}>
        <X aria-hidden />
      </button>
    </div>
  );
  const add = (name: string, change: (scene: Simulation) => void) => (
    <button className="quiet" onClick={() => edit(change)}>
      <Plus aria-hidden /> {name}
    </button>
  );
  /** Leaves empty optional text out of the file. */
  const optional = (field: "title" | "note" | "function") => (scene: Simulation, value: string) => {
    if (value) scene[field] = value;
    else delete scene[field];
  };

  return (
    <>
      {text("title", "Title", scene.title ?? "", optional("title"))}
      {text("note", "Explanation below it", scene.note ?? "", optional("note"))}
      <p className="hint">
        Formulas can use + - * / ^ and brackets, sin, cos, tan, tanh, exp, ln, sqrt, abs, pi and e, and the names of your
        sliders. Write 2*x, not 2x.
      </p>

      <fieldset>
        <legend>Sliders for readers</legend>
        {controls.map(({ name, label, value, min, max }, i) => {
          const place = `controls.${i}`;
          return row(place, `slider ${i + 1}`, (scene) => scene.controls.splice(i, 1), [
            text(`${place}.name`, "Name", name, (scene, value) => (scene.controls[i]!.name = value.trim())),
            text(`${place}.label`, "Label", label, (scene, value) => (scene.controls[i]!.label = value)),
            number(`${place}.value`, "Value", value, (scene, value) => (scene.controls[i]!.value = value)),
            number(`${place}.min`, "Smallest", min, (scene, value) => (scene.controls[i]!.min = value)),
            number(`${place}.max`, "Largest", max, (scene, value) => (scene.controls[i]!.max = value)),
          ]);
        })}
        {add("Add slider", ({ controls }) => {
          const name = newName();
          controls.push({ name, label: name, value: 1, min: 0, max: 5 });
        })}
      </fieldset>

      <fieldset>
        <legend>Lines</legend>
        {text("function", "A function f(x) to use below (optional)", scene.function ?? "", optional("function"))}
        {curves.map(({ label, formula }, i) => {
          const place = `curves.${i}`;
          return row(place, `line ${i + 1}`, (scene) => {
            scene.curves!.splice(i, 1);
            if (scene.curves!.length === 0) delete scene.curves;
          }, [
            text(`${place}.label`, "Label", label, (scene, value) => (scene.curves![i]!.label = value)),
            text(`${place}.formula`, "Formula with x", formula, (scene, value) => (scene.curves![i]!.formula = value)),
          ]);
        })}
        {curves.length > 0 && (
          <div className="row">
            {number("from", "x from", scene.from!, (scene, value) => (scene.from = value))}
            {number("to", "x to", scene.to!, (scene, value) => (scene.to = value))}
          </div>
        )}
        {add("Add line", (scene) => {
          scene.from ??= -5;
          scene.to ??= 5;
          (scene.curves ??= []).push({ label: "Line", formula: scene.function ? "f'(x)" : "x" });
        })}
      </fieldset>

      <fieldset>
        <legend>Steps</legend>
        {!steps && (
          <>
            <p className="hint">Repeats a calculation, where each step continues from the one before.</p>
            {add("Add steps", (scene) => {
              const name = newName();
              const values = [{ name, start: "1", next: `${name}/2` }];
              scene.steps = { count: 10, values, results: [{ label: name, formula: name }] };
            })}
          </>
        )}
        {steps && (
          <>
            {number("steps.count", "Number of steps", steps.count, (scene, value) => (scene.steps!.count = value))}
            {steps.values.map(({ name, start, next }, i) => {
              const place = `steps.values.${i}`;
              return row(place, `number ${i + 1}`, (scene) => scene.steps!.values.splice(i, 1), [
                text(`${place}.name`, "Name", name, (s, value) => (s.steps!.values[i]!.name = value.trim())),
                text(`${place}.start`, "Starts at", start, (s, value) => (s.steps!.values[i]!.start = value)),
                text(`${place}.next`, "Becomes", next, (s, value) => (s.steps!.values[i]!.next = value)),
              ]);
            })}
            {add("Add number", (scene) => {
              const name = newName();
              scene.steps!.values.push({ name, start: "0", next: name });
            })}
            {(steps.results ?? []).map(({ label, formula }, i) => {
              const place = `steps.results.${i}`;
              return row(place, `result ${i + 1}`, (scene) => {
                scene.steps!.results!.splice(i, 1);
                if (scene.steps!.results!.length === 0) delete scene.steps!.results;
              }, [
                text(`${place}.label`, "Show step by step", label, (s, value) => (s.steps!.results![i]!.label = value)),
                text(`${place}.formula`, "Formula", formula, (s, value) => (s.steps!.results![i]!.formula = value)),
              ]);
            })}
            {add("Show a result step by step", ({ steps }) => {
              const name = steps!.values[0]?.name ?? "1";
              (steps!.results ??= []).push({ label: name, formula: name });
            })}
            {steps.point
              ? row("steps.point", "dots", (scene) => delete scene.steps!.point, [
                  text("steps.point.x", "Dots at x", steps.point.x, (s, value) => (s.steps!.point!.x = value)),
                  text("steps.point.y", "Dots at y", steps.point.y, (s, value) => (s.steps!.point!.y = value)),
                ])
              : add("Show steps as dots", (scene) => {
                  const x = scene.steps!.values[0]?.name ?? "0";
                  scene.steps!.point = { x, y: scene.function ? `f(${x})` : "0" };
                })}
            <button className="quiet" onClick={() => edit((scene) => delete scene.steps)}>
              <X aria-hidden /> Remove steps
            </button>
          </>
        )}
      </fieldset>
    </>
  );
}

interface NumberProps {
  label: string;
  value: number;
  wrong: boolean;
  onChange: (value: number) => void;
}

/** Keeps what is typed, such as `-` or `0.`, until it is a number. */
function NumberField({ label, value, wrong, onChange }: NumberProps) {
  const [typed, setTyped] = useState(String(value));
  const read = (text: string) => (text.trim() === "" ? NaN : Number(text.replace(",", ".")));
  // Changed elsewhere, for example by undoing.
  if (Number.isFinite(read(typed)) && read(typed) !== value) setTyped(String(value));
  const isNumber = Number.isFinite(read(typed));
  return (
    <label>
      {label}
      <input
        inputMode="decimal"
        aria-invalid={wrong || !isNumber}
        value={typed}
        onChange={({ target }) => {
          setTyped(target.value);
          if (Number.isFinite(read(target.value))) onChange(read(target.value));
        }}
        onBlur={() => setTyped(String(value))}
      />
    </label>
  );
}
