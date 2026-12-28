use hypomnema_math::{Dual, Expr, MAX_NESTING, MAX_SOURCE_CHARS};

/// Value and derivative at `x`.
fn at(source: &str, x: f64) -> (f64, f64) {
    let expr = Expr::parse(source).unwrap();
    assert!(expr.variables().len() <= 1, "{source}");
    let result = expr.evaluate(&[Dual::variable(x)]);
    (result.value, result.slope)
}

fn message(source: &str) -> String {
    Expr::parse(source).unwrap_err().to_string()
}

#[test]
fn follows_math_precedence() {
    for (source, expected) in [
        ("1 + 2 * 3", 7.0),
        ("(1 + 2) * 3", 9.0),
        ("10 - 4 - 3", 3.0),
        ("12 / 3 / 2", 2.0),
        ("-2^2", -4.0),
        ("2^3^2", 512.0),
        ("2^-1", 0.5),
        ("2 * -3", -6.0),
        ("--2", 2.0),
        ("1.5e3 + .5", 1500.5),
        ("cos(pi) + ln(e)", 0.0),
        ("abs(-3) + sqrt(16)", 7.0),
    ] {
        assert_eq!(at(source, 0.0).0, expected, "{source}");
    }
}

#[test]
fn derivatives_match_hand_worked_ones() {
    let x = 0.7_f64;
    for (source, slope) in [
        ("5", 0.0),
        ("x^2", 2.0 * x),
        ("3*x^3 - x", 9.0 * x * x - 1.0),
        ("1/x", -1.0 / (x * x)),
        ("x/(1+x)", 1.0 / ((1.0 + x) * (1.0 + x))),
        ("sin(2*x)", 2.0 * (2.0 * x).cos()),
        ("cos(x)", -x.sin()),
        ("tan(x)", 1.0 / x.cos().powi(2)),
        ("exp(x^2)", 2.0 * x * (x * x).exp()),
        ("ln(x)", 1.0 / x),
        ("sqrt(x)", 0.5 / x.sqrt()),
        ("tanh(x)", 1.0 - x.tanh().powi(2)),
        ("abs(-x)", 1.0),
        ("2^x", 2.0_f64.ln() * 2.0_f64.powf(x)),
        ("x^x", x.powf(x) * (x.ln() + 1.0)),
    ] {
        let actual = at(source, x).1;
        assert!((actual - slope).abs() < 1e-12, "{source}: {actual} {slope}");
    }
}

#[test]
fn derivatives_are_defined_at_zero() {
    for (source, slope) in [("x^2", 0.0), ("x^1", 1.0), ("x^0", 0.0), ("abs(x)", 0.0)] {
        assert_eq!(at(source, 0.0).1, slope, "{source}");
    }
    assert_eq!(at("x + sqrt(0)", 0.0), (0.0, 1.0));
}

#[test]
fn variables_are_listed_once_in_order() {
    let expr = Expr::parse("lr * w + b_1 * w + η").unwrap();
    assert_eq!(expr.variables(), ["lr", "w", "b_1", "η"]);
}

#[test]
fn mistakes_are_explained_where_they_are() {
    for (source, expected) in [
        ("", "the expression is incomplete at character 1"),
        ("2 +", "the expression is incomplete at character 4"),
        ("2x", "expected an operator such as + or * at character 2"),
        ("(1", "expected ')' at character 3"),
        ("1)", "this ')' has no matching '(' at character 2"),
        (
            "η * eval(1)",
            "there is no function called 'eval' at character 5",
        ),
        (
            "sin + 1",
            "'sin' needs a value, as in sin(x) at character 5",
        ),
        ("1e999", "'1e999' is not a usable number at character 1"),
        (".", "'.' is not a usable number at character 1"),
        ("a; b", "expected an operator such as + or * at character 2"),
        ("$x", "did not expect '$' at character 1"),
    ] {
        assert_eq!(message(source), expected, "{source:?}");
    }
}

#[test]
fn size_and_nesting_are_limited() {
    assert!(message(&"1+".repeat(MAX_SOURCE_CHARS)).contains("too long"));
    for open in ["(", "-", "2^", "sin("] {
        assert!(message(&open.repeat(MAX_NESTING + 1)).contains("nested too deeply"));
    }
}
