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
        parse::parse(source)
    }

    /// Variable names in order of first use; `evaluate` takes values in this order.
    pub fn variables(&self) -> &[String] {
        &self.variables
    }

    /// How much work one evaluation is, for execution budgets.
    pub fn cost(&self) -> u64 {
        self.ops.len() as u64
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
