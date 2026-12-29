use std::collections::BTreeMap;

use hypomnema_math::{Definition, Dual, Expr};
use serde::{Deserialize, Serialize};

/// Points of each curve. Enough to look smooth at the width of a page.
const POINTS: u32 = 240;
const MAX_STEPS: u32 = 1_000;
const MAX_ITEMS: usize = 12;
/// Elementary operations in one run. Takes a few milliseconds.
const MAX_OPERATIONS: u64 = 5_000_000;

/// Larger numbers count as growing without limit, so that a chart can still be scaled.
const MAX_VALUE: f64 = 1e100;

/// A simulation as authors write it in a lesson: numbers that readers can change, curves, and
/// steps that build on each other. Formulas may use `f(…)` and its slope `f'(…)`.
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "simulation.ts"))]
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Scene {
    #[serde(default)]
    pub controls: Vec<Control>,
    /// `f(x)`.
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<String>"))]
    pub function: Option<String>,
    /// Drawn over `x` from `from` to `to`.
    #[serde(default)]
    pub curves: Vec<Formula>,
    #[serde(default)]
    pub from: f64,
    #[serde(default)]
    pub to: f64,
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<Steps>"))]
    pub steps: Option<Steps>,
}

/// A number the reader can change.
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "simulation.ts"))]
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Control {
    /// What formulas call it.
    pub name: String,
    pub label: String,
    pub value: f64,
    pub min: f64,
    pub max: f64,
}

#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "simulation.ts"))]
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Formula {
    pub label: String,
    pub formula: String,
}

/// Repeats a calculation. All values change together at the end of a step.
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "simulation.ts"))]
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Steps {
    pub count: u32,
    pub values: Vec<Changing>,
    /// Shown in a chart of their own, step by step.
    #[serde(default)]
    pub results: Vec<Formula>,
    /// Shown among the curves.
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<Point>"))]
    pub point: Option<Point>,
}

#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "simulation.ts"))]
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Changing {
    pub name: String,
    pub start: String,
    pub next: String,
}

#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "simulation.ts"))]
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Point {
    pub x: String,
    pub y: String,
}

/// What to draw. All numbers are finite; `null` is where a curve has no value.
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "simulation.ts"))]
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Drawing {
    pub x: Vec<f64>,
    pub curves: Vec<Vec<Option<f64>>>,
    /// The point after each step, starting before the first.
    pub path: Vec<(f64, f64)>,
    /// Each result after each step, starting before the first.
    pub results: Vec<Vec<f64>>,
    /// The values grew without limit or became undefined after so many steps.
    pub stopped: Option<u32>,
}

/// Which field of a scene is wrong, and why.
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "simulation.ts"))]
#[derive(Debug, Clone, PartialEq, Serialize, thiserror::Error)]
#[error("{place}: {message}")]
pub struct SceneError {
    /// Such as `curves.0.formula`.
    pub place: String,
    pub message: String,
}

type Result<T> = std::result::Result<T, SceneError>;

fn wrong<T>(place: impl Into<String>, message: impl Into<String>) -> Result<T> {
    Err(SceneError {
        place: place.into(),
        message: message.into(),
    })
}

/// Takes a scene and settings by control name as JSON. Returns `{ drawing }` or `{ error }`,
/// whose text is for the author.
pub fn run_scene(scene: &str, settings: &str) -> String {
    let parse = || {
        let scene: Scene = serde_json::from_str(scene)?;
        Ok((scene, serde_json::from_str(settings)?))
    };
    let result = match parse() {
        Ok((scene, settings)) => scene.run(&settings),
        Err(error) => {
            let error: serde_json::Error = error;
            wrong("", error.to_string())
        }
    };
    let json = match result {
        Ok(drawing) => serde_json::json!({ "drawing": drawing }),
        Err(error) => serde_json::json!({ "error": error }),
    };
    json.to_string()
}

/// A formula with every variable resolved to its place among the known names.
struct Compiled {
    expr: Expr,
    from: Vec<usize>,
}

struct Compiler {
    names: Vec<String>,
    definition: Option<Definition>,
}

impl Compiler {
    fn compile(&self, place: &str, source: &str, known: usize) -> Result<Compiled> {
        let expr = match &self.definition {
            Some(definition) => Expr::parse_with(source, definition),
            None => Expr::parse(source),
        };
        let expr = expr.or_else(|error| wrong(place, error.to_string()))?;
        let find = |variable: &String| {
            let found = self.names[..known].iter().position(|name| name == variable);
            found.map_or_else(
                || wrong(place, format!("'{variable}' is not known here")),
                Ok,
            )
        };
        let from = expr.variables().iter().map(find).collect::<Result<_>>()?;
        Ok(Compiled { expr, from })
    }

    fn declare(&mut self, place: &str, name: &str) -> Result<()> {
        // Must be readable as a variable, and mean only one thing.
        let own = Expr::parse(name).is_ok_and(|expr| expr.variables() == [name]);
        if !own || name == "f" || name == "x" {
            return wrong(place, format!("{name:?} cannot be used as a name"));
        }
        if self.names.iter().any(|other| other == name) {
            return wrong(place, format!("{name:?} is used twice"));
        }
        self.names.push(name.to_owned());
        Ok(())
    }
}

struct Machine {
    values: Vec<Dual>,
    arguments: Vec<Dual>,
    left: u64,
}

impl Machine {
    fn run(&mut self, formula: &Compiled) -> Result<f64> {
        let Some(left) = self.left.checked_sub(formula.expr.cost()) else {
            return wrong("steps", "this simulation takes too long. Use fewer steps");
        };
        self.left = left;
        self.arguments.clear();
        let values = formula.from.iter().map(|index| self.values[*index]);
        self.arguments.extend(values);
        Ok(formula.expr.evaluate(&self.arguments).value)
    }
}

impl Scene {
    /// Runs with `settings` in place of the values of the controls they name. Numbers outside
    /// a control's limits are moved to the nearest limit.
    pub fn run(&self, settings: &BTreeMap<String, f64>) -> Result<Drawing> {
        let steps = self.steps.as_ref();
        let lists = [
            ("controls", self.controls.len()),
            ("curves", self.curves.len()),
            ("steps.values", steps.map_or(0, |steps| steps.values.len())),
            (
                "steps.results",
                steps.map_or(0, |steps| steps.results.len()),
            ),
        ];
        if let Some((place, _)) = lists.iter().find(|(_, count)| *count > MAX_ITEMS) {
            return wrong(*place, format!("there can be at most {MAX_ITEMS}"));
        }
        let mut compiler = Compiler {
            names: Vec::new(),
            definition: None,
        };
        let mut machine = Machine {
            values: Vec::new(),
            arguments: Vec::new(),
            left: MAX_OPERATIONS,
        };
        for (index, control) in self.controls.iter().enumerate() {
            compiler.declare(&format!("controls.{index}.name"), &control.name)?;
            let Control {
                value, min, max, ..
            } = *control;
            let finite = min.is_finite() && max.is_finite();
            if !finite || min >= max || !(min..=max).contains(&value) {
                let place = format!("controls.{index}.value");
                return wrong(place, "the value must be between the smallest and largest");
            }
            let value = settings.get(&control.name).copied().unwrap_or(value);
            let value = if value.is_nan() {
                min
            } else {
                value.clamp(min, max)
            };
            machine.values.push(Dual::constant(value));
        }
        if let Some(source) = self.function.as_deref().filter(|s| !s.trim().is_empty()) {
            let definition = Definition::new("f", "x", source);
            let definition = definition.or_else(|e| wrong("function", e.to_string()))?;
            // Everything in it but `x` must be a control.
            compiler.names.push("x".into());
            compiler.compile("function", source, compiler.names.len())?;
            compiler.names.pop();
            compiler.definition = Some(definition);
        }

        let mut drawing = Drawing::default();
        self.draw_curves(&mut compiler, &mut machine, &mut drawing)?;
        if let Some(steps) = steps {
            repeat(steps, &mut compiler, &mut machine, &mut drawing)?;
        }
        Ok(drawing)
    }

    fn draw_curves(
        &self,
        compiler: &mut Compiler,
        machine: &mut Machine,
        drawing: &mut Drawing,
    ) -> Result<()> {
        if self.curves.is_empty() {
            return Ok(());
        }
        let (from, to) = (self.from, self.to);
        if !(from.is_finite() && to.is_finite() && (to - from).is_finite() && from < to) {
            return wrong("to", "the end of the axis must be after its start");
        }
        compiler.names.push("x".into());
        let known = compiler.names.len();
        let compile = |(index, curve): (usize, &Formula)| {
            compiler.compile(&format!("curves.{index}.formula"), &curve.formula, known)
        };
        let curves = self.curves.iter().enumerate().map(compile);
        let curves = curves.collect::<Result<Vec<_>>>()?;
        compiler.names.pop();

        let width = f64::from(POINTS);
        let x = |index: u32| from + (to - from) * (f64::from(index) / width);
        drawing.x = (0..=POINTS).map(x).collect();
        for curve in &curves {
            let mut values = Vec::new();
            for x in &drawing.x {
                machine.values.push(Dual::constant(*x));
                let value = machine.run(curve);
                machine.values.pop();
                values.push(Some(value?).filter(|value| is_usable(*value)));
            }
            drawing.curves.push(values);
        }
        Ok(())
    }
}

fn is_usable(value: f64) -> bool {
    value.abs() <= MAX_VALUE
}

fn repeat(
    steps: &Steps,
    compiler: &mut Compiler,
    machine: &mut Machine,
    drawing: &mut Drawing,
) -> Result<()> {
    if !(1..=MAX_STEPS).contains(&steps.count) {
        return wrong("steps.count", format!("choose 1 to {MAX_STEPS} steps"));
    }
    // A start can use the controls only.
    let controls = compiler.names.len();
    let mut starts = Vec::new();
    for (index, value) in steps.values.iter().enumerate() {
        let place = format!("steps.values.{index}");
        compiler.declare(&format!("{place}.name"), &value.name)?;
        starts.push(compiler.compile(&format!("{place}.start"), &value.start, controls)?);
    }
    let known = compiler.names.len();
    let compile = |(place, source): (String, &String)| compiler.compile(&place, source, known);
    let next = steps.values.iter().enumerate();
    let next = next.map(|(i, value)| (format!("steps.values.{i}.next"), &value.next));
    let next = next.map(compile).collect::<Result<Vec<_>>>()?;
    let results = steps.results.iter().enumerate();
    let results = results.map(|(i, r)| (format!("steps.results.{i}.formula"), &r.formula));
    let results = results.map(compile).collect::<Result<Vec<_>>>()?;
    let point = steps.point.as_ref().map(|point| {
        let x = compile(("steps.point.x".into(), &point.x))?;
        Ok((x, compile(("steps.point.y".into(), &point.y))?))
    });
    let point = point.transpose()?;

    for start in &starts {
        let value = machine.run(start)?;
        machine.values.push(Dual::constant(value));
    }
    drawing.results = vec![Vec::new(); results.len()];
    for step in 0..=steps.count {
        let shown = results.iter().chain(point.iter().flat_map(|(x, y)| [x, y]));
        let shown = shown.map(|formula| machine.run(formula));
        let shown = shown.collect::<Result<Vec<_>>>()?;
        let known = machine.values[controls..].iter().map(|value| value.value);
        if !known.chain(shown.iter().copied()).all(is_usable) {
            drawing.stopped = Some(step);
            break;
        }
        for (list, value) in drawing.results.iter_mut().zip(&shown) {
            list.push(*value);
        }
        if let [.., x, y] = shown[..]
            && point.is_some()
        {
            drawing.path.push((x, y));
        }
        let values = next.iter().map(|formula| machine.run(formula));
        let values = values.collect::<Result<Vec<_>>>()?;
        for (index, value) in values.into_iter().enumerate() {
            machine.values[controls + index] = Dual::constant(value);
        }
    }
    Ok(())
}
