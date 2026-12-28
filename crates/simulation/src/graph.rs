use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "simulation.ts"))]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Graph {
    pub nodes: Vec<Node>,
}

#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "simulation.ts"))]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Node {
    pub id: String,
    #[serde(flatten)]
    pub kind: NodeKind,
}

#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "simulation.ts"))]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum NodeKind {
    /// A number the reader can change.
    Parameter { value: f64, min: f64, max: f64 },
    /// The value of an expression. `inputs` maps its variables to node IDs.
    Expression {
        expression: String,
        inputs: BTreeMap<String, String>,
    },
    /// The derivative of an expression with respect to one of its variables.
    Derivative {
        expression: String,
        variable: String,
        inputs: BTreeMap<String, String>,
    },
    /// Repeats `body`, the only way to feed a result back in. `body` can read the states and
    /// any number outside. It gives a list per `record` entry with `steps + 1` values: the
    /// start and the result of each step.
    Iteration {
        steps: u32,
        states: Vec<State>,
        body: Vec<Node>,
        record: Vec<String>,
    },
}

#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "simulation.ts"))]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct State {
    pub id: String,
    /// Node outside the iteration that gives the first value.
    pub initial: String,
    /// Node in the body, or a state, that gives the value for the next step.
    pub next: String,
}
