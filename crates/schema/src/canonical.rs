use serde::Serialize;
use serde_json::Value;

use crate::SchemaError;

/// Largest magnitude below which every integer is exact in an `f64`.
const MAX_EXACT_INTEGER: f64 = 9_007_199_254_740_992.0;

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

/// JavaScript has one number type, so `1.0` comes back from the editor as `1`.
fn normalize_numbers(value: &mut Value) {
    match value {
        Value::Number(number) if number.is_f64() => {
            if let Some(float) = number.as_f64()
                && float.fract() == 0.0
                && float.abs() < MAX_EXACT_INTEGER
            {
                *value = Value::from(float as i64);
            }
        }
        Value::Array(items) => items.iter_mut().for_each(normalize_numbers),
        Value::Object(fields) => fields.values_mut().for_each(normalize_numbers),
        _ => {}
    }
}
