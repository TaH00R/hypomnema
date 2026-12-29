//! Math expressions typed by authors, such as `w^2 + sin(3*w)`.
//!
//! Only the operators, functions and constants listed here exist; there is no way to reach
//! anything else. Never call `f64::sin` and friends in this crate: they differ between
//! platforms (D10 in `docs/DECISIONS.md`).

mod dual;
mod parse;

pub use dual::Dual;

pub const MAX_SOURCE_CHARS: usize = 1_000;
pub const MAX_NESTING: usize = 64;

/// A parsed expression, stored in postfix order so evaluation is a flat loop.
#[derive(Debug, Clone, PartialEq)]
pub struct Expr {
    ops: Vec<Op>,
    variables: Vec<String>,
    /// The function of the author that `Op::Own` and `Op::OwnSlope` call.
    own: Option<Box<Own>>,
}

/// A function that an author defines, such as `f(x) = a*x^2`.
#[derive(Debug, Clone, PartialEq)]
pub struct Definition {
    name: String,
    variable: String,
    body: Expr,
}

impl Definition {
    pub fn new(name: &str, variable: &str, source: &str) -> Result<Self, ParseError> {
        Ok(Self {
            name: name.to_owned(),
            variable: variable.to_owned(),
            body: Expr::parse(source)?,
        })
    }
}

#[derive(Debug, Clone, PartialEq)]
struct Own {
    body: Expr,
    /// For each variable of `body`, the variable of the caller. `None` is the argument.
    from: Vec<Option<usize>>,
}

impl Own {
    fn call(&self, argument: Dual, values: &[Dual]) -> Dual {
        let value = |from: &Option<usize>| from.map_or(argument, |index| values[index]);
        self.body
            .evaluate(&self.from.iter().map(value).collect::<Vec<_>>())
    }

    /// The slope at `argument`. Its own slope is not known, so it is not a number wherever
    /// it would matter.
    fn slope(&self, argument: Dual, values: &[Dual]) -> Dual {
        let fixed: Vec<Dual> = values.iter().map(|v| Dual::constant(v.value)).collect();
        let result = self.call(Dual::variable(argument.value), &fixed);
        let others = self.from.iter().flatten().map(|index| values[*index].slope);
        let is_fixed = argument.slope == 0.0 && others.into_iter().all(|slope| slope == 0.0);
        Dual {
            // Outside the function's domain there is no slope either.
            value: if result.value.is_finite() {
                result.slope
            } else {
                f64::NAN
            },
            slope: if is_fixed { 0.0 } else { f64::NAN },
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Op {
    Number(f64),
    /// Index into `Expr::variables`.
    Variable(usize),
    Negate,
    Add,
    Subtract,
    Multiply,
    Divide,
    Power,
    Call(Function),
    Own,
    OwnSlope,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Function {
    Abs,
    Cos,
    Exp,
    Ln,
    Sin,
    Sqrt,
    Tan,
    Tanh,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("{message} at character {position}")]
pub struct ParseError {
    /// Counted in characters from 1.
    pub position: usize,
    pub message: String,
}

impl Expr {
    pub fn parse(source: &str) -> Result<Self, ParseError> {
        parse::parse(source, None)
    }

    /// Also allows `f(…)`, and `f'(…)` for its slope, where `f` is the definition's name.
    pub fn parse_with(source: &str, definition: &Definition) -> Result<Self, ParseError> {
        parse::parse(source, Some(definition))
    }

    /// Variable names in order of first use; `evaluate` takes values in this order.
    pub fn variables(&self) -> &[String] {
        &self.variables
    }

    /// How much work one evaluation is, for execution budgets.
    pub fn cost(&self) -> u64 {
        let own = self.own.as_ref().map_or(0, |own| own.body.cost());
        let calls = |op: &&Op| matches!(op, Op::Own | Op::OwnSlope);
        self.ops.len() as u64 + self.ops.iter().filter(calls).count() as u64 * own
    }

    /// The result may be infinite or NaN; callers decide how to report that.
    ///
    /// # Panics
    /// If `values` is shorter than [`Expr::variables`].
    pub fn evaluate(&self, values: &[Dual]) -> Dual {
        let mut stack: Vec<Dual> = Vec::with_capacity(self.ops.len());
        for op in &self.ops {
            // The parser only produces balanced sequences.
            let mut pop = || stack.pop().expect("operand");
            let result = match *op {
                Op::Number(number) => Dual::constant(number),
                Op::Variable(index) => values[index],
                Op::Negate => pop().negate(),
                Op::Call(function) => pop().call(function),
                Op::Own => self.own.as_ref().expect("own").call(pop(), values),
                Op::OwnSlope => self.own.as_ref().expect("own").slope(pop(), values),
                binary => {
                    let (right, left) = (pop(), pop());
                    match binary {
                        Op::Add => left.add(right),
                        Op::Subtract => left.subtract(right),
                        Op::Multiply => left.multiply(right),
                        Op::Divide => left.divide(right),
                        _ => left.power(right),
                    }
                }
            };
            stack.push(result);
        }
        stack.pop().expect("result")
    }
}
