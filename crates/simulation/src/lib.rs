//! Runs simulation graphs built by authors.
//!
//! Phase 0 prototype: the graph shape is not yet part of the frozen source format.
//! A graph is checked once by [`Simulation::new`] and can then be run many times. Runs are
//! deterministic, use no I/O, and stop at the given [`Limits`].

mod compile;
mod graph;
mod run;
mod scene;

pub use compile::GraphError;
pub use graph::{Graph, Node, NodeKind, State};
pub use run::{Limits, Output, RunError, Stopped, Value};
pub use scene::{Changing, Control, Drawing, Formula, Point, Scene, SceneError, Steps, run_scene};

/// A checked graph, ready to run.
#[derive(Debug, Clone)]
pub struct Simulation {
    parameters: Vec<compile::Parameter>,
    /// In dependency order.
    steps: Vec<compile::Step>,
    slots: usize,
}
