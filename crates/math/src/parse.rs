use std::f64::consts;

use crate::{Definition, Expr, Function, MAX_NESTING, MAX_SOURCE_CHARS, Op, Own, ParseError};

pub fn parse(source: &str, definition: Option<&Definition>) -> Result<Expr, ParseError> {
    let mut parser = Parser {
        chars: source.chars().take(MAX_SOURCE_CHARS + 1).collect(),
        position: 0,
        depth: 0,
        ops: Vec::new(),
        variables: Vec::new(),
        definition,
        own: None,
    };
    if parser.chars.len() > MAX_SOURCE_CHARS {
        parser.position = MAX_SOURCE_CHARS;
        return Err(parser.error("the expression is too long"));
    }
    parser.sum()?;
    match parser.peek() {
        None => Ok(Expr {
            ops: parser.ops,
            variables: parser.variables,
            own: parser.own.map(Box::new),
        }),
        Some(')') => Err(parser.error("this ')' has no matching '('")),
        Some(_) => Err(parser.error("expected an operator such as + or *")),
    }
}

struct Parser<'a> {
    chars: Vec<char>,
    position: usize,
    depth: usize,
    ops: Vec<Op>,
    variables: Vec<String>,
    definition: Option<&'a Definition>,
    own: Option<Own>,
}

type Parsed = Result<(), ParseError>;

impl Parser<'_> {
    /// The next character that is not a space.
    fn peek(&mut self) -> Option<char> {
        while self.current().is_some_and(char::is_whitespace) {
            self.position += 1;
        }
        self.current()
    }

    fn current(&self) -> Option<char> {
        self.chars.get(self.position).copied()
    }

    fn error(&self, message: impl Into<String>) -> ParseError {
        ParseError {
            position: self.position + 1,
            message: message.into(),
        }
    }

    fn sum(&mut self) -> Parsed {
        self.product()?;
        while let Some(op) = match self.peek() {
            Some('+') => Some(Op::Add),
            Some('-') => Some(Op::Subtract),
            _ => None,
        } {
            self.position += 1;
            self.product()?;
            self.ops.push(op);
        }
        Ok(())
    }

    fn product(&mut self) -> Parsed {
        self.signed()?;
        while let Some(op) = match self.peek() {
            Some('*') => Some(Op::Multiply),
            Some('/') => Some(Op::Divide),
            _ => None,
        } {
            self.position += 1;
            self.signed()?;
            self.ops.push(op);
        }
        Ok(())
    }

    /// Binds looser than `^`, so `-x^2` is `-(x^2)`. All recursion passes through here.
    fn signed(&mut self) -> Parsed {
        if self.depth == MAX_NESTING {
            return Err(self.error("the expression is nested too deeply"));
        }
        self.depth += 1;
        if self.peek() == Some('-') {
            self.position += 1;
            self.signed()?;
            self.ops.push(Op::Negate);
        } else {
            self.atom()?;
            if self.peek() == Some('^') {
                self.position += 1;
                self.signed()?; // Right-associative: 2^3^2 is 2^(3^2).
                self.ops.push(Op::Power);
            }
        }
        self.depth -= 1;
        Ok(())
    }

    fn atom(&mut self) -> Parsed {
        match self.peek() {
            Some('(') => self.group(),
            Some(c) if c.is_ascii_digit() || c == '.' => self.number(),
            Some(c) if c.is_alphabetic() => self.name(),
            Some(c) => Err(self.error(format!("did not expect '{c}'"))),
            None => Err(self.error("the expression is incomplete")),
        }
    }

    fn group(&mut self) -> Parsed {
        self.position += 1;
        self.sum()?;
        if self.peek() != Some(')') {
            return Err(self.error("expected ')'"));
        }
        self.position += 1;
        Ok(())
    }

    fn number(&mut self) -> Parsed {
        let start = self.position;
        let digits = |parser: &mut Self| {
            let from = parser.position;
            while parser.current().is_some_and(|c| c.is_ascii_digit()) {
                parser.position += 1;
            }
            parser.position > from
        };
        digits(self);
        if self.current() == Some('.') {
            self.position += 1;
            digits(self);
        }
        // `2e3` is a number, but in `2e` the `e` is not part of it.
        let mantissa_end = self.position;
        if matches!(self.current(), Some('e' | 'E')) {
            self.position += 1;
            if matches!(self.current(), Some('+' | '-')) {
                self.position += 1;
            }
            if !digits(self) {
                self.position = mantissa_end;
            }
        }
        let text: String = self.chars[start..self.position].iter().collect();
        match text.parse::<f64>() {
            Ok(number) if number.is_finite() => {
                self.ops.push(Op::Number(number));
                Ok(())
            }
            _ => {
                self.position = start;
                Err(self.error(format!("'{text}' is not a usable number")))
            }
        }
    }

    fn name(&mut self) -> Parsed {
        let start = self.position;
        while self
            .current()
            .is_some_and(|c| c.is_alphanumeric() || c == '_')
        {
            self.position += 1;
        }
        let name: String = self.chars[start..self.position].iter().collect();
        if let Some(definition) = self.definition.filter(|d| d.name == name) {
            return self.own(definition);
        }
        if self.peek() == Some('(') {
            let Some(function) = function(&name) else {
                self.position = start;
                return Err(self.error(format!("there is no function called '{name}'")));
            };
            self.group()?;
            self.ops.push(Op::Call(function));
            return Ok(());
        }
        if function(&name).is_some() {
            return Err(self.error(format!("'{name}' needs a value, as in {name}(x)")));
        }
        let op = match name.as_str() {
            "pi" => Op::Number(consts::PI),
            "e" => Op::Number(consts::E),
            _ => Op::Variable(self.variable(&name)),
        };
        self.ops.push(op);
        Ok(())
    }

    fn variable(&mut self, name: &str) -> usize {
        let known = self.variables.iter().position(|v| v == name);
        known.unwrap_or_else(|| {
            self.variables.push(name.to_owned());
            self.variables.len() - 1
        })
    }

    /// A call of the author's function, after its name.
    fn own(&mut self, definition: &Definition) -> Parsed {
        let is_slope = matches!(self.peek(), Some('\'' | '’'));
        if is_slope {
            self.position += 1;
        }
        if self.peek() != Some('(') {
            let name = &definition.name;
            return Err(self.error(format!("'{name}' needs a value, as in {name}(x)")));
        }
        if self.own.is_none() {
            let body = definition.body.clone();
            let from = body
                .variables()
                .iter()
                .map(|name| (*name != definition.variable).then(|| self.variable(name)));
            let from = from.collect();
            self.own = Some(Own { body, from });
        }
        self.group()?;
        self.ops.push(if is_slope { Op::OwnSlope } else { Op::Own });
        Ok(())
    }
}

fn function(name: &str) -> Option<Function> {
    Some(match name {
        "abs" => Function::Abs,
        "cos" => Function::Cos,
        "exp" => Function::Exp,
        "ln" => Function::Ln,
        "sin" => Function::Sin,
        "sqrt" => Function::Sqrt,
        "tan" => Function::Tan,
        "tanh" => Function::Tanh,
        _ => return None,
    })
}
