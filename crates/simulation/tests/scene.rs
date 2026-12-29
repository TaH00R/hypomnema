use std::collections::BTreeMap;

use hypomnema_simulation::{Drawing, Scene, SceneError};
use serde_json::{Value, json};

fn run(scene: Value, settings: &[(&str, f64)]) -> Result<Drawing, SceneError> {
    let settings: BTreeMap<_, _> = settings.iter().map(|(n, v)| (n.to_string(), *v)).collect();
    serde_json::from_value::<Scene>(scene)
        .unwrap()
        .run(&settings)
}

fn descent() -> Value {
    json!({
        "controls": [
            {"name": "r", "label": "Rate", "value": 0.1, "min": 0, "max": 2},
            {"name": "s", "label": "Start", "value": 5, "min": -9, "max": 9},
            {"name": "a", "label": "Steepness", "value": 1, "min": 0.1, "max": 3},
        ],
        "function": "a*x^2",
        "curves": [{"label": "Loss", "formula": "f(x)"}, {"label": "Slope", "formula": "f'(x)"}],
        "from": -10, "to": 10,
        "steps": {
            "count": 50,
            "values": [{"name": "w", "start": "s", "next": "w - r*f'(w)"}],
            "results": [{"label": "Loss", "formula": "f(w)"}],
            "point": {"x": "w", "y": "f(w)"},
        },
    })
}

#[test]
fn gradient_descent_follows_the_formula() {
    let drawing = run(descent(), &[]).unwrap();
    assert_eq!(drawing.path.len(), 51);
    for (n, (w, loss)) in drawing.path.iter().enumerate() {
        // w shrinks by 1 - 2r in every step.
        let expected = 5.0 * 0.8_f64.powi(n as i32);
        assert!((w - expected).abs() <= expected * 1e-13, "{n}");
        assert_eq!(*loss, w * w);
        assert_eq!(drawing.results[0][n], *loss);
    }
    assert_eq!(
        (drawing.x[0], drawing.x[120], drawing.x[240]),
        (-10.0, 0.0, 10.0)
    );
    assert_eq!(
        (drawing.curves[0][240], drawing.curves[1][240]),
        (Some(100.0), Some(20.0))
    );
    let steeper = run(descent(), &[("a", 3.0)]).unwrap();
    assert_eq!(steeper.curves[1][240], Some(60.0));
}

#[test]
fn divergence_is_shown_until_numbers_end() {
    let mut scene = descent();
    scene["steps"]["count"] = 1000.into();
    let drawing = run(scene, &[("r", 2.0)]).unwrap();
    let stopped = drawing.stopped.unwrap() as usize;
    assert_eq!(drawing.path.len(), stopped);
    assert!(
        stopped > 100
            && drawing
                .path
                .iter()
                .all(|(w, y)| w.is_finite() && y.is_finite())
    );
}

#[test]
fn curves_have_gaps_where_they_are_not_defined() {
    let scene = json!({"curves": [{"label": "", "formula": "ln(x)"}, {"label": "", "formula": "1/x"}], "from": -1, "to": 1});
    let drawing = run(scene, &[]).unwrap();
    assert_eq!(
        (drawing.curves[0][0], drawing.curves[0][240]),
        (None, Some(0.0))
    );
    assert_eq!(
        (drawing.curves[1][0], drawing.curves[1][120]),
        (Some(-1.0), None)
    );
}

#[test]
fn settings_stay_within_the_limits() {
    let low = run(descent(), &[("s", -1e300)]).unwrap();
    assert_eq!(low.path[0].0, -9.0);
    assert_eq!(
        run(descent(), &[("s", f64::NAN), ("other", 1.0)])
            .unwrap()
            .path[0]
            .0,
        -9.0
    );
}

#[test]
fn mistakes_name_their_place() {
    let place = |path: &str, value: Value| {
        let mut scene = descent();
        *scene.pointer_mut(path).unwrap() = value;
        run(scene, &[]).unwrap_err().place
    };
    assert_eq!(place("/function", json!("a*")), "function");
    assert_eq!(place("/function", json!("b*x")), "function");
    assert_eq!(place("/function", json!("f(x)")), "function");
    assert_eq!(place("/curves/1/formula", json!("w")), "curves.1.formula");
    assert_eq!(place("/curves/0/formula", json!("f")), "curves.0.formula");
    assert_eq!(
        place("/steps/values/0/start", json!("w")),
        "steps.values.0.start"
    );
    assert_eq!(
        place("/steps/values/0/next", json!("x")),
        "steps.values.0.next"
    );
    assert_eq!(place("/steps/point/y", json!("alert(1)")), "steps.point.y");
    assert_eq!(place("/steps/count", json!(1001)), "steps.count");
    assert_eq!(place("/controls/1/name", json!("r")), "controls.1.name");
    for name in ["f", "x", "sin", "pi", "2", "a b", "", "a+b", " q"] {
        assert_eq!(
            place("/controls/1/name", json!(name)),
            "controls.1.name",
            "{name}"
        );
    }
    assert_eq!(place("/controls/1/value", json!(10)), "controls.1.value");
    assert_eq!(place("/to", json!(-10)), "to");
}

#[test]
fn work_is_bounded() {
    let long = vec!["f(w)"; 190].join("+");
    let mut scene = descent();
    scene["function"] = format!("0*({})", vec!["x"; 490].join("+")).into();
    scene["steps"]["count"] = 1000.into();
    scene["steps"]["values"][0]["next"] = long.into();
    assert_eq!(run(scene, &[]).unwrap_err().place, "steps");
    let mut scene = descent();
    scene["curves"] = vec![json!({"label": "", "formula": "x"}); 13].into();
    assert_eq!(run(scene, &[]).unwrap_err().place, "curves");
}

#[test]
fn the_slope_of_a_slope_is_never_guessed() {
    use hypomnema_math::{Definition, Dual, Expr};
    let f = Definition::new("f", "x", "x^3").unwrap();
    let at = |source: &str| {
        Expr::parse_with(source, &f)
            .unwrap()
            .evaluate(&[Dual::variable(2.0)])
    };
    assert_eq!((at("f(2*x)").value, at("f(2*x)").slope), (64.0, 96.0));
    assert_eq!(at("f'(x)").value, 12.0);
    assert!(at("f'(x)").slope.is_nan());
}
