use hypomnema_simulation::run_scene;
use wasm_bindgen::prelude::*;

/// See `run_scene`.
#[wasm_bindgen(js_name = runScene)]
pub fn run_scene_js(scene: &str, settings: &str) -> String {
    run_scene(scene, settings)
}
