//! Browser bindings for the core. Pages cross the boundary as JSON text, so Rust alone
//! decides how source files are written.

use hypomnema_schema::{
    BlockEdit, SchemaError, join_page, parse_page, split_page, to_canonical_json, validate_page,
};
use wasm_bindgen::prelude::*;

/// Parses a page and returns its canonical source text, with defaults filled in.
#[wasm_bindgen(js_name = canonicalizePage)]
pub fn canonicalize_page_js(source: &str) -> Result<String, JsError> {
    Ok(canonicalize_page(source)?)
}

/// Returns the page's problems as a JSON array of `Issue`.
#[wasm_bindgen(js_name = validatePage)]
pub fn validate_page_js(source: &str) -> Result<String, JsError> {
    Ok(page_issues(source)?)
}

/// Returns the page as `PageParts` JSON.
#[wasm_bindgen(js_name = splitPage)]
pub fn split_page_js(source: &str) -> Result<String, JsError> {
    Ok(serde_json::to_string(&split_page(source)?)?)
}

/// Takes `PageParts.page`, the title and a JSON array of `BlockEdit`; returns canonical source.
#[wasm_bindgen(js_name = joinPage)]
pub fn join_page_js(page: &str, title: &str, edits: &str) -> Result<String, JsError> {
    let edits: Vec<BlockEdit> = serde_json::from_str(edits)?;
    Ok(to_canonical_json(&join_page(page, title, edits)?)?)
}

// `JsError` only works inside a JavaScript host, so native tests call these instead.

pub fn canonicalize_page(source: &str) -> Result<String, SchemaError> {
    to_canonical_json(&parse_page(source)?)
}

pub fn page_issues(source: &str) -> Result<String, SchemaError> {
    Ok(serde_json::to_string(&validate_page(&parse_page(source)?))?)
}
