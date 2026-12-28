use serde::Serialize;
use serde_json::Value;

use crate::SchemaError;

/// Serializes to the single canonical text form, so equal content gives equal bytes.
pub fn to_canonical_json<T: Serialize>(value: &T) -> Result<String, SchemaError> {
    let mut value = serde_json::to_value(value)?;
    normalize_numbers(&mut value);
    // A no-op today, but another dependency could turn on serde_json's `preserve_order`.
    value.sort_all_objects();
    let mut text = serde_json::to_string_pretty(&value)?;
    text.push('\n');
    Ok(text)
}

/// JavaScript has one number type, so `1.0` comes back from the editor as `1` and `1e16` as
/// `10000000000000000`. Whole floats are rewritten to the integer JavaScript would print:
/// `Display` gives the same shortest digits padded with zeros. Values beyond 64 bits do not
/// parse as integers and stay floats on both sides.
fn normalize_numbers(value: &mut Value) {
    match value {
        Value::Number(number) if number.is_f64() => {
            if let Some(float) = number.as_f64()
                && float.fract() == 0.0
            {
                let digits = float.to_string();
                if let Ok(integer) = digits.parse::<i64>() {
                    *value = integer.into();
                } else if let Ok(integer) = digits.parse::<u64>() {
                    *value = integer.into();
                }
            }
        }
        Value::Array(items) => items.iter_mut().for_each(normalize_numbers),
        Value::Object(fields) => fields.values_mut().for_each(normalize_numbers),
        _ => {}
    }
}
