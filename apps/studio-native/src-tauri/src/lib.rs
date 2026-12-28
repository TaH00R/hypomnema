//! Native shell around the web studio.
//!
//! It defines no commands and grants no capabilities, so page content cannot reach the
//! system. Anything added here needs an entry in `docs/THREAT_MODEL.md` (17).

pub fn builder() -> tauri::Builder<tauri::Wry> {
    tauri::Builder::default()
}

pub fn context() -> tauri::Context {
    tauri::generate_context!()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    builder()
        .run(context())
        .expect("the studio could not start");
}
