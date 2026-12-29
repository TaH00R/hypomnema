//! Browser bindings for the core. Pages cross the boundary as JSON text, so Rust alone
//! decides how source files are written.

use hypomnema_document::{Edit, Files, apply, load, new_project, plan_site, suggest_layout};
use hypomnema_markdown::{Notes, import_notes};
use hypomnema_schema::{
    BlockEdit, Layout, SchemaError, join_page, parse_page, split_page, to_canonical_json,
    validate_page,
};
use hypomnema_simulation::{Graph, Limits, Simulation, run_scene};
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

/// Runs a `Graph` with a JSON object of parameter values; returns `Output` JSON.
#[wasm_bindgen(js_name = runSimulation)]
pub fn run_simulation_js(graph: &str, parameters: &str) -> Result<String, JsError> {
    run_simulation(graph, parameters).map_err(|error| JsError::new(&error))
}

/// Takes a JSON object of file texts by path; returns `Project` JSON.
#[wasm_bindgen(js_name = loadProject)]
pub fn load_project_js(files: &str) -> Result<String, JsError> {
    load_project(files).map_err(|error| JsError::new(&error))
}

/// Returns the files an `Edit` changes, as a JSON array of `Change`.
#[wasm_bindgen(js_name = editProject)]
pub fn edit_project_js(files: &str, edit: &str) -> Result<String, JsError> {
    edit_project(files, edit).map_err(|error| JsError::new(&error))
}

/// Returns the files of an empty project. `layout` is `Layout` JSON.
#[wasm_bindgen(js_name = newProject)]
pub fn new_project_js(id: &str, title: &str, layout: &str) -> Result<String, JsError> {
    let layout: Layout = serde_json::from_str(layout)?;
    Ok(serde_json::to_string(&new_project(id, title, layout)?)?)
}

/// Takes a JSON object of file texts by path; returns `SitePlan` JSON.
#[wasm_bindgen(js_name = planSite)]
pub fn plan_site_js(files: &str) -> Result<String, JsError> {
    let files: Files = serde_json::from_str(files)?;
    Ok(serde_json::to_string(&plan_site(&files)?)?)
}

/// Takes a JSON object of file texts by path and `Notes` JSON; returns `Import` JSON.
#[wasm_bindgen(js_name = importNotes)]
pub fn import_notes_js(files: &str, notes: &str) -> Result<String, JsError> {
    let files: Files = serde_json::from_str(files)?;
    let notes: Notes = serde_json::from_str(notes)?;
    Ok(serde_json::to_string(&import_notes(&files, &notes)?)?)
}

/// Runs a simulation in a lesson. See `run_scene`.
#[wasm_bindgen(js_name = runScene)]
pub fn run_scene_js(scene: &str, settings: &str) -> String {
    run_scene(scene, settings)
}

/// Takes a JSON array of paths; returns `Suggestion` JSON.
#[wasm_bindgen(js_name = suggestLayout)]
pub fn suggest_layout_js(paths: &str) -> Result<String, JsError> {
    let paths: Vec<String> = serde_json::from_str(paths)?;
    Ok(serde_json::to_string(&suggest_layout(&paths))?)
}

// `JsError` only works inside a JavaScript host, so native tests call these instead.

pub fn canonicalize_page(source: &str) -> Result<String, SchemaError> {
    to_canonical_json(&parse_page(source)?)
}

pub fn page_issues(source: &str) -> Result<String, SchemaError> {
    Ok(serde_json::to_string(&validate_page(&parse_page(source)?))?)
}

/// Errors are readable text; the caller shows them to the author.
pub fn run_simulation(graph: &str, parameters: &str) -> Result<String, String> {
    let graph: Graph = serde_json::from_str(graph).map_err(|e| e.to_string())?;
    let parameters = serde_json::from_str(parameters).map_err(|e| e.to_string())?;
    let simulation = Simulation::new(&graph).map_err(|e| e.to_string())?;
    let output = simulation
        .run(&parameters, Limits::default())
        .map_err(|e| e.to_string())?;
    serde_json::to_string(&output).map_err(|e| e.to_string())
}

pub fn load_project(files: &str) -> Result<String, String> {
    let files: Files = serde_json::from_str(files).map_err(|e| e.to_string())?;
    let project = load(&files).map_err(|e| e.to_string())?;
    serde_json::to_string(&project).map_err(|e| e.to_string())
}

pub fn edit_project(files: &str, edit: &str) -> Result<String, String> {
    let files: Files = serde_json::from_str(files).map_err(|e| e.to_string())?;
    let edit: Edit = serde_json::from_str(edit).map_err(|e| e.to_string())?;
    let changes = apply(&files, edit).map_err(|e| e.to_string())?;
    serde_json::to_string(&changes).map_err(|e| e.to_string())
}
