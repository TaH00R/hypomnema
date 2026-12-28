use std::collections::BTreeMap;

use hypomnema_math::Dual;
use serde::Serialize;

use crate::Simulation;
use crate::compile::{Evaluate, Iterate, Step};

/// Hard stops for one run.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limits {
    /// Elementary operations, such as one addition or one `sin`.
    pub operations: u64,
    /// Numbers kept in lists.
    pub recorded: u64,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            operations: 10_000_000,
            recorded: 100_000,
        }
    }
}

/// Recorded values by node or state ID.
type Lists = BTreeMap<String, Vec<f64>>;

#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum RunError {
    #[error("there is no parameter called {id:?}")]
    UnknownParameter { id: String },
    #[error("{id:?} must be between {min} and {max}")]
    ParameterOutOfRange { id: String, min: f64, max: f64 },
    #[error("the result of {node:?} is not a finite number")]
    NotFinite { node: String },
    #[error("the simulation is too large: it needs more than {limit} operations")]
    TooManyOperations { limit: u64 },
    #[error("the simulation is too large: it records more than {limit} values")]
    TooManyRecorded { limit: u64 },
}

#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "simulation.ts"))]
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(untagged)]
pub enum Value {
    Number(f64),
    Lists(Lists),
}

#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "simulation.ts"))]
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Output {
    /// The result of every top-level node. All numbers are finite.
    pub values: BTreeMap<String, Value>,
    /// Iterations that ended early because a value grew too large or became undefined,
    /// as happens when gradient descent diverges. Their lists hold the steps before that.
    pub stopped: Vec<Stopped>,
}

#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "simulation.ts"))]
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Stopped {
    pub iteration: String,
    /// The node whose result was not a finite number.
    pub node: String,
    pub step: u32,
}

impl Simulation {
    /// Runs with `parameters` replacing the default values of the parameters they name.
    pub fn run(
        &self,
        parameters: &BTreeMap<String, f64>,
        limits: Limits,
    ) -> Result<Output, RunError> {
        if let Some(id) = parameters
            .keys()
            .find(|id| self.parameters.iter().all(|p| p.id != **id))
        {
            return Err(RunError::UnknownParameter { id: id.clone() });
        }
        let mut run = Run {
            slots: vec![0.0; self.slots],
            arguments: Vec::new(),
            limits,
            left: limits,
        };
        let mut output = Output {
            values: BTreeMap::new(),
            stopped: Vec::new(),
        };
        for parameter in &self.parameters {
            let (min, max) = (parameter.min, parameter.max);
            let value = *parameters.get(&parameter.id).unwrap_or(&parameter.value);
            if !(min..=max).contains(&value) {
                let id = parameter.id.clone();
                return Err(RunError::ParameterOutOfRange { id, min, max });
            }
            run.slots[parameter.slot] = value;
            output
                .values
                .insert(parameter.id.clone(), Value::Number(value));
        }
        for step in &self.steps {
            match step {
                Step::Evaluate(node) => {
                    let value = run.evaluate(node)?;
                    output.values.insert(node.id.clone(), Value::Number(value));
                }
                Step::Iterate(node) => {
                    let (lists, stopped) = run.iterate(node)?;
                    output.values.insert(node.id.clone(), Value::Lists(lists));
                    output.stopped.extend(stopped);
                }
            }
        }
        Ok(output)
    }
}

struct Run {
    /// Current value of every node and state.
    slots: Vec<f64>,
    /// Reused between evaluations to avoid allocating each time.
    arguments: Vec<Dual>,
    limits: Limits,
    left: Limits,
}

impl Run {
    fn evaluate(&mut self, node: &Evaluate) -> Result<f64, RunError> {
        self.spend(node.expr.cost())?;
        self.arguments.clear();
        for (index, slot) in node.inputs.iter().enumerate() {
            let value = self.slots[*slot];
            self.arguments
                .push(if node.derivative == Some(Some(index)) {
                    Dual::variable(value)
                } else {
                    Dual::constant(value)
                });
        }
        let result = node.expr.evaluate(&self.arguments);
        let value = match node.derivative {
            // Outside the function's domain there is no slope either.
            Some(_) if result.value.is_finite() => result.slope,
            _ => result.value,
        };
        if !value.is_finite() {
            let node = node.id.clone();
            return Err(RunError::NotFinite { node });
        }
        self.slots[node.slot] = value;
        Ok(value)
    }

    fn iterate(&mut self, node: &Iterate) -> Result<(Lists, Option<Stopped>), RunError> {
        let mut recorded = vec![Vec::new(); node.record.len()];
        let mut stopped = None;
        for &(state, initial, _) in &node.states {
            self.slots[state] = self.slots[initial];
        }
        'steps: for step in 0..=node.steps {
            // Charged even for an empty body, so no loop is free.
            self.spend(1 + node.states.len() as u64)?;
            for body in &node.body {
                match self.evaluate(body) {
                    Err(RunError::NotFinite { node: failed }) => {
                        stopped = Some(Stopped {
                            iteration: node.id.clone(),
                            node: failed,
                            step,
                        });
                        break 'steps;
                    }
                    result => result?,
                };
            }
            let count = node.record.len() as u64;
            let limit = self.limits.recorded;
            self.left.recorded = (self.left.recorded)
                .checked_sub(count)
                .ok_or(RunError::TooManyRecorded { limit })?;
            for (list, (_, slot)) in recorded.iter_mut().zip(&node.record) {
                list.push(self.slots[*slot]);
            }
            // Read every new value before writing any, so states update together.
            let next: Vec<f64> = node.states.iter().map(|s| self.slots[s.2]).collect();
            for (&(state, ..), value) in node.states.iter().zip(next) {
                self.slots[state] = value;
            }
        }
        let names = node.record.iter().map(|(name, _)| name.clone());
        Ok((names.zip(recorded).collect(), stopped))
    }

    fn spend(&mut self, operations: u64) -> Result<(), RunError> {
        let limit = self.limits.operations;
        self.left.operations = (self.left.operations)
            .checked_sub(operations)
            .ok_or(RunError::TooManyOperations { limit })?;
        Ok(())
    }
}
