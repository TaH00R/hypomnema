use std::collections::BTreeMap;

use hypomnema_simulation::{Graph, Limits, Output, RunError, Simulation, Value};
use serde_json::{Value as Json, json};

const DESCENT: &str = include_str!("../../../tests/fixtures/simulations/gradient-descent.sim.json");

fn build(graph: Json) -> Result<Simulation, String> {
    let graph: Graph = serde_json::from_value(graph).unwrap();
    Simulation::new(&graph).map_err(|e| e.to_string())
}

fn descend(start: f64, lr: f64) -> Output {
    let graph = serde_json::from_str(DESCENT).unwrap();
    let parameters = BTreeMap::from([("start".into(), start), ("lr".into(), lr)]);
    Simulation::new(&graph)
        .unwrap()
        .run(&parameters, Limits::default())
        .unwrap()
}

fn list<'a>(output: &'a Output, node: &str, name: &str) -> &'a [f64] {
    match &output.values[node] {
        Value::Lists(lists) => &lists[name],
        Value::Number(_) => panic!("{node} is a number"),
    }
}

fn parameter(id: &str) -> Json {
    json!({"id": id, "type": "parameter", "value": 1, "min": 0, "max": 2})
}

fn expression(id: &str, expression: &str, inputs: Json) -> Json {
    json!({"id": id, "type": "expression", "expression": expression, "inputs": inputs})
}

/// Counts up from 1 for `steps` steps.
fn counter(steps: u32) -> Json {
    json!({"nodes": [parameter("one"), {
        "id": "loop", "type": "iteration", "steps": steps,
        "states": [{"id": "n", "initial": "one", "next": "more"}],
        "body": [expression("more", "n + 1", json!({"n": "n"}))],
        "record": ["n"]
    }]})
}

#[test]
fn gradient_descent_follows_the_closed_form() {
    // Converging, oscillating, standing still and flipping sign forever.
    for lr in [0.1, 0.9, 0.0, 1.0] {
        let output = descend(5.0, lr);
        let w = list(&output, "descent", "w");
        assert_eq!(w.len(), 51);
        for (n, actual) in w.iter().enumerate() {
            let exact = 5.0 * (1.0 - 2.0 * lr).powi(n as i32);
            // Each step rounds a few times, so the relative error stays below n * 1e-15.
            let tolerance = exact.abs() * 1e-15 * (n as f64 + 1.0);
            assert!((actual - exact).abs() <= tolerance, "lr {lr}, step {n}");
            assert_eq!(list(&output, "descent", "loss")[n], actual * actual);
        }
        assert_eq!(output.stopped, []);
    }
}

#[test]
fn divergence_keeps_the_steps_before_overflow() {
    let mut graph: Json = serde_json::from_str(DESCENT).unwrap();
    graph["nodes"][2]["steps"] = json!(5000);
    let parameters = BTreeMap::from([("lr".into(), 2.0)]);
    let output = build(graph).unwrap().run(&parameters, Limits::default());
    let output = output.unwrap();
    let step = output.stopped[0].step as usize;
    let loss = list(&output, "descent", "loss");
    assert_eq!(loss.len(), step);
    assert!(step > 300 && loss.iter().all(|l| l.is_finite()));
}

#[test]
fn a_loop_outside_an_iteration_is_rejected() {
    let graph = json!({"nodes": [
        parameter("p"),
        expression("a", "x + p", json!({"x": "b", "p": "p"})),
        expression("b", "x", json!({"x": "a"})),
    ]});
    assert_eq!(
        build(graph).unwrap_err(),
        "these nodes depend on each other in a loop: a, b. Use an iteration node to repeat steps"
    );
    let own = json!({"nodes": [expression("a", "a", json!({"a": "a"}))]});
    assert!(build(own).unwrap_err().contains("loop: a."));
    // Also inside a body: only states carry values from one step to the next.
    let mut body = counter(3);
    body["nodes"][1]["body"] = json!([expression("more", "m", json!({"m": "more"}))]);
    assert!(build(body).unwrap_err().contains("loop: more."));
}

#[test]
fn runaway_graphs_are_stopped() {
    let run = |graph: Json, limits| build(graph).unwrap().run(&BTreeMap::new(), limits);
    let small = Limits {
        operations: 1_000,
        recorded: 100,
    };
    assert_eq!(
        run(counter(u32::MAX), small),
        Err(RunError::TooManyRecorded { limit: 100 })
    );
    let mut silent = counter(u32::MAX);
    silent["nodes"][1]["record"] = json!([]);
    assert_eq!(
        run(silent.clone(), small),
        Err(RunError::TooManyOperations { limit: 1_000 })
    );
    silent["nodes"][1]["body"] = json!([]);
    silent["nodes"][1]["states"] = json!([]);
    assert!(run(silent, Limits::default()).is_err());
    assert!(run(counter(99), small).is_ok());
}

#[test]
fn states_update_together() {
    let graph = json!({"nodes": [parameter("one"), expression("two", "2", json!({})), {
        "id": "swap", "type": "iteration", "steps": 2,
        "states": [
            {"id": "a", "initial": "one", "next": "b"},
            {"id": "b", "initial": "two", "next": "a"}
        ],
        "body": [], "record": ["a", "b"]
    }]});
    let output = build(graph)
        .unwrap()
        .run(&BTreeMap::new(), Limits::default());
    let output = output.unwrap();
    assert_eq!(list(&output, "swap", "a"), [1.0, 2.0, 1.0]);
    assert_eq!(list(&output, "swap", "b"), [2.0, 1.0, 2.0]);
}

#[test]
fn wiring_mistakes_are_named() {
    for (nodes, expected) in [
        (
            json!([parameter("a"), parameter("a")]),
            "\"a\" is used more than once",
        ),
        (
            json!([expression("a", "x", json!({"x": "gone"}))]),
            "refers to \"gone\"",
        ),
        (
            json!([expression("a", "x", json!({}))]),
            "\"x\" in \"a\" is not connected",
        ),
        (
            json!([expression("a", "2 +", json!({}))]),
            "incomplete at character 4",
        ),
        (
            json!([{"id": "a", "type": "parameter", "value": 3, "min": 0, "max": 2}]),
            "min <= value <= max",
        ),
    ] {
        let error = build(json!({"nodes": nodes})).unwrap_err();
        assert!(error.contains(expected), "{error}");
    }
    let mut lists = counter(1);
    let nodes = lists["nodes"].as_array_mut().unwrap();
    nodes.push(expression("a", "x", json!({"x": "loop"})));
    assert!(build(lists).unwrap_err().contains("gives lists"));
    let mut inner = counter(1);
    let nodes = inner["nodes"].as_array_mut().unwrap();
    nodes.push(expression("a", "x", json!({"x": "more"})));
    assert!(build(inner).unwrap_err().contains("cannot reach"));
    let mut nested = counter(1);
    nested["nodes"][1]["body"][0] = parameter("more");
    assert!(build(nested).unwrap_err().contains("inside an iteration"));
}

#[test]
fn bad_parameters_and_results_are_errors() {
    let simulation = build(json!({"nodes": [
        parameter("x"), expression("y", "1/x", json!({"x": "x"}))
    ]}))
    .unwrap();
    let run = |id: &str, value| {
        let result = simulation.run(&BTreeMap::from([(id.into(), value)]), Limits::default());
        result.unwrap_err().to_string()
    };
    assert_eq!(run("x", 0.0), "the result of \"y\" is not a finite number");
    assert_eq!(run("x", 9.0), "\"x\" must be between 0 and 2");
    assert_eq!(run("x", f64::NAN), "\"x\" must be between 0 and 2");
    assert_eq!(run("z", 1.0), "there is no parameter called \"z\"");
}
