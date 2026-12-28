use std::collections::HashMap;

use hypomnema_math::{Expr, ParseError};

use crate::{Graph, Node, NodeKind, Simulation};

const MAX_NODES: usize = 1_000;

#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum GraphError {
    #[error("the graph has more than {MAX_NODES} nodes")]
    TooManyNodes,
    #[error("ID {id:?} is used more than once")]
    DuplicateId { id: String },
    #[error("{node:?} refers to {missing:?}, which it cannot reach")]
    UnknownNode { node: String, missing: String },
    #[error("{node:?} needs a number, but {input:?} gives lists")]
    NotANumber { node: String, input: String },
    #[error("these nodes depend on each other in a loop: {}. Use an iteration node to repeat steps", nodes.join(", "))]
    Cycle { nodes: Vec<String> },
    #[error("the expression in {node:?} is not valid: {error}")]
    Expression { node: String, error: ParseError },
    #[error("variable {variable:?} in {node:?} is not connected")]
    UnconnectedVariable { node: String, variable: String },
    #[error("the value and limits of {node:?} must be finite numbers with min <= value <= max")]
    InvalidParameter { node: String },
    #[error("{node:?} cannot be placed inside an iteration")]
    NotAllowedInIteration { node: String },
}

#[derive(Debug, Clone)]
pub struct Parameter {
    pub id: String,
    pub slot: usize,
    pub value: f64,
    pub min: f64,
    pub max: f64,
}

/// One node with every name resolved to the slot that holds its value.
#[derive(Debug, Clone)]
pub enum Step {
    Evaluate(Evaluate),
    Iterate(Iterate),
}

#[derive(Debug, Clone)]
pub struct Evaluate {
    pub id: String,
    pub slot: usize,
    pub expr: Expr,
    /// Slot of each expression variable.
    pub inputs: Vec<usize>,
    /// Which expression variable to differentiate by. `Some(None)` is one that does not
    /// occur in the expression, giving 0.
    pub derivative: Option<Option<usize>>,
}

#[derive(Debug, Clone)]
pub struct Iterate {
    pub id: String,
    pub steps: u32,
    /// `(state, initial, next)` slots.
    pub states: Vec<(usize, usize, usize)>,
    pub body: Vec<Evaluate>,
    pub record: Vec<(String, usize)>,
}

/// What an ID refers to: a number's slot, or `None` for an iteration's lists.
type Scope<'a> = HashMap<&'a str, Option<usize>>;

impl Simulation {
    pub fn new(graph: &Graph) -> Result<Self, GraphError> {
        let mut compiler = Compiler::default();
        let mut scope = Scope::new();
        for node in &graph.nodes {
            let slot = compiler.declare(&node.id)?;
            let is_number = !matches!(node.kind, NodeKind::Iteration { .. });
            scope.insert(&node.id, is_number.then_some(slot));
            if let NodeKind::Iteration { states, body, .. } = &node.kind {
                for id in states
                    .iter()
                    .map(|s| &s.id)
                    .chain(body.iter().map(|n| &n.id))
                {
                    compiler.declare(id)?;
                }
            }
        }

        let mut parameters = Vec::new();
        let mut steps = Vec::new();
        for node in in_dependency_order(&graph.nodes)? {
            let id = &node.id;
            match &node.kind {
                &NodeKind::Parameter { value, min, max } => {
                    let finite = min.is_finite() && max.is_finite();
                    if !finite || !(min..=max).contains(&value) {
                        return Err(GraphError::InvalidParameter { node: id.clone() });
                    }
                    parameters.push(Parameter {
                        id: id.clone(),
                        slot: compiler.slots[id],
                        value,
                        min,
                        max,
                    });
                }
                NodeKind::Iteration {
                    steps: count,
                    states,
                    body,
                    record,
                } => {
                    let mut inner = scope.clone();
                    let local = states
                        .iter()
                        .map(|s| &s.id)
                        .chain(body.iter().map(|n| &n.id));
                    for name in local {
                        inner.insert(name, Some(compiler.slots[name]));
                    }
                    let states = states
                        .iter()
                        .map(|state| {
                            Ok((
                                compiler.slots[&state.id],
                                number(&scope, id, &state.initial)?,
                                number(&inner, id, &state.next)?,
                            ))
                        })
                        .collect::<Result<_, _>>()?;
                    let body = in_dependency_order(body)?
                        .into_iter()
                        .map(|node| compiler.evaluate(node, &inner))
                        .collect::<Result<_, _>>()?;
                    let record = record
                        .iter()
                        .map(|name| Ok((name.clone(), number(&inner, id, name)?)))
                        .collect::<Result<_, _>>()?;
                    steps.push(Step::Iterate(Iterate {
                        id: id.clone(),
                        steps: *count,
                        states,
                        body,
                        record,
                    }));
                }
                _ => steps.push(Step::Evaluate(compiler.evaluate(node, &scope)?)),
            }
        }
        Ok(Self {
            parameters,
            steps,
            slots: compiler.slots.len(),
        })
    }
}

#[derive(Default)]
struct Compiler {
    slots: HashMap<String, usize>,
}

impl Compiler {
    fn declare(&mut self, id: &str) -> Result<usize, GraphError> {
        let slot = self.slots.len();
        if slot == MAX_NODES {
            return Err(GraphError::TooManyNodes);
        }
        match self.slots.insert(id.to_owned(), slot) {
            None => Ok(slot),
            Some(_) => Err(GraphError::DuplicateId { id: id.to_owned() }),
        }
    }

    fn evaluate(&self, node: &Node, scope: &Scope) -> Result<Evaluate, GraphError> {
        let id = &node.id;
        let (expression, inputs, by) = match &node.kind {
            NodeKind::Expression { expression, inputs } => (expression, inputs, None),
            NodeKind::Derivative {
                expression,
                variable,
                inputs,
            } => (expression, inputs, Some(variable)),
            _ => return Err(GraphError::NotAllowedInIteration { node: id.clone() }),
        };
        let expr = Expr::parse(expression).map_err(|error| GraphError::Expression {
            node: id.clone(),
            error,
        })?;
        let slots = expr
            .variables()
            .iter()
            .map(|variable| match inputs.get(variable) {
                Some(input) => number(scope, id, input),
                None => Err(GraphError::UnconnectedVariable {
                    node: id.clone(),
                    variable: variable.clone(),
                }),
            })
            .collect::<Result<_, _>>()?;
        Ok(Evaluate {
            id: id.clone(),
            slot: self.slots[id],
            inputs: slots,
            derivative: by.map(|by| expr.variables().iter().position(|v| v == by)),
            expr,
        })
    }
}

fn number(scope: &Scope, node: &str, input: &str) -> Result<usize, GraphError> {
    match scope.get(input) {
        Some(Some(slot)) => Ok(*slot),
        Some(None) => Err(GraphError::NotANumber {
            node: node.to_owned(),
            input: input.to_owned(),
        }),
        None => Err(GraphError::UnknownNode {
            node: node.to_owned(),
            missing: input.to_owned(),
        }),
    }
}

/// Every ID a node reads, including reads from inside an iteration's body.
fn dependencies(node: &Node) -> Vec<&str> {
    match &node.kind {
        NodeKind::Parameter { .. } => Vec::new(),
        NodeKind::Expression { inputs, .. } | NodeKind::Derivative { inputs, .. } => {
            inputs.values().map(String::as_str).collect()
        }
        NodeKind::Iteration { states, body, .. } => states
            .iter()
            .map(|state| state.initial.as_str())
            .chain(body.iter().flat_map(dependencies))
            .collect(),
    }
}

/// Orders sibling nodes so each comes after what it reads. IDs that are not siblings are
/// ignored here and checked when names are resolved.
fn in_dependency_order(nodes: &[Node]) -> Result<Vec<&Node>, GraphError> {
    let index: HashMap<&str, usize> = nodes
        .iter()
        .enumerate()
        .map(|(i, node)| (node.id.as_str(), i))
        .collect();
    let mut waiting_for = vec![0; nodes.len()];
    let mut readers = vec![Vec::new(); nodes.len()];
    for (reader, node) in nodes.iter().enumerate() {
        for source in dependencies(node).iter().filter_map(|id| index.get(id)) {
            readers[*source].push(reader);
            waiting_for[reader] += 1;
        }
    }
    let mut order: Vec<usize> = (0..nodes.len()).filter(|&i| waiting_for[i] == 0).collect();
    let mut next = 0;
    while let Some(&done) = order.get(next) {
        next += 1;
        for &reader in &readers[done] {
            waiting_for[reader] -= 1;
            if waiting_for[reader] == 0 {
                order.push(reader);
            }
        }
    }
    if order.len() < nodes.len() {
        let stuck = nodes
            .iter()
            .zip(&waiting_for)
            .filter(|(_, left)| **left > 0);
        return Err(GraphError::Cycle {
            nodes: stuck.map(|(node, _)| node.id.clone()).collect(),
        });
    }
    Ok(order.into_iter().map(|i| &nodes[i]).collect())
}
