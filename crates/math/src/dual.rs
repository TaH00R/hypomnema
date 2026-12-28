use crate::Function;

/// A value together with its derivative, so derivatives are exact instead of estimated.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Dual {
    pub value: f64,
    pub slope: f64,
}

impl Dual {
    pub fn constant(value: f64) -> Self {
        Self { value, slope: 0.0 }
    }

    /// The variable being differentiated by.
    pub fn variable(value: f64) -> Self {
        Self { value, slope: 1.0 }
    }

    pub(crate) fn negate(self) -> Self {
        Self {
            value: -self.value,
            slope: -self.slope,
        }
    }

    pub(crate) fn add(self, other: Self) -> Self {
        Self {
            value: self.value + other.value,
            slope: self.slope + other.slope,
        }
    }

    pub(crate) fn subtract(self, other: Self) -> Self {
        self.add(other.negate())
    }

    pub(crate) fn multiply(self, other: Self) -> Self {
        Self {
            value: self.value * other.value,
            slope: scaled(self.slope, other.value) + scaled(other.slope, self.value),
        }
    }

    pub(crate) fn divide(self, other: Self) -> Self {
        let value = self.value / other.value;
        Self {
            value,
            slope: scaled(self.slope, 1.0 / other.value) - scaled(other.slope, value / other.value),
        }
    }

    pub(crate) fn power(self, exponent: Self) -> Self {
        let value = libm::pow(self.value, exponent.value);
        // Split so that x^2 at x = 0 never touches ln(0).
        let by_base = if exponent.value == 0.0 {
            0.0
        } else {
            scaled(
                self.slope,
                exponent.value * libm::pow(self.value, exponent.value - 1.0),
            )
        };
        let by_exponent = scaled(exponent.slope, value * libm::log(self.value));
        Self {
            value,
            slope: by_base + by_exponent,
        }
    }

    pub(crate) fn call(self, function: Function) -> Self {
        let x = self.value;
        let (value, derivative) = match function {
            // The slope of |x| at 0 is undefined; 0 is the usual choice.
            Function::Abs if x == 0.0 => (0.0, 0.0),
            Function::Abs => (libm::fabs(x), libm::copysign(1.0, x)),
            Function::Cos => (libm::cos(x), -libm::sin(x)),
            Function::Exp => (libm::exp(x), libm::exp(x)),
            Function::Ln => (libm::log(x), 1.0 / x),
            Function::Sin => (libm::sin(x), libm::cos(x)),
            Function::Sqrt => (libm::sqrt(x), 0.5 / libm::sqrt(x)),
            Function::Tan => {
                let tan = libm::tan(x);
                (tan, 1.0 + tan * tan)
            }
            Function::Tanh => {
                let tanh = libm::tanh(x);
                (tanh, 1.0 - tanh * tanh)
            }
        };
        Self {
            value,
            slope: scaled(self.slope, derivative),
        }
    }
}

/// A constant has slope 0 even where the function's own derivative is infinite.
fn scaled(slope: f64, factor: f64) -> f64 {
    if slope == 0.0 { 0.0 } else { slope * factor }
}
