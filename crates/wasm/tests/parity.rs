//! Records what native Rust produces for every parity input. `packages/core/tests` compares
//! the browser against the same file. Run with `UPDATE_GOLDEN=1` to rewrite it.

use std::{collections::BTreeMap, fs, path::Path};

use hypomnema_wasm::{canonicalize_page, edit_project, load_project, page_issues, run_simulation};
use serde_json::{Value, json};

const TESTS: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../tests");

#[test]
fn native_output_matches_golden_file() {
    let tests = Path::new(TESTS);
    let mut results = BTreeMap::<String, Value>::new();
    for dir in ["fixtures/pages", "parity/inputs"] {
        for entry in fs::read_dir(tests.join(dir)).unwrap() {
            let path = entry.unwrap().path();
            let source = fs::read_to_string(&path).unwrap();
            let result = match canonicalize_page(&source) {
                Ok(canonical) => {
                    json!({"canonical": canonical, "issues": page_issues(&source).unwrap()})
                }
                Err(error) => json!({"error": error.to_string()}),
            };
            let name = path.file_name().unwrap().to_str().unwrap();
            results.insert(format!("{dir}/{name}"), result);
        }
    }
    compare(&results, "expected.json");
}

#[test]
fn native_simulations_match_golden_file() {
    let dir = Path::new(TESTS).join("fixtures/simulations");
    let mut results = BTreeMap::<String, Value>::new();
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        let graph = fs::read_to_string(&path).unwrap();
        let output = run_simulation(&graph, "{}").unwrap();
        let name = path.file_name().unwrap().to_str().unwrap();
        results.insert(name.to_owned(), output.into());
    }
    compare(&results, "simulations.json");
}

/// Each fixture is `{ files, edits }`; every edit starts from the same files.
#[test]
fn native_project_results_match_golden_file() {
    let source = fs::read_to_string(Path::new(TESTS).join("fixtures/projects/course.json"));
    let fixture: Value = serde_json::from_str(&source.unwrap()).unwrap();
    let files = fixture["files"].to_string();
    let mut results = BTreeMap::<String, Value>::new();
    results.insert("load".into(), load_project(&files).unwrap().into());
    for (name, edit) in fixture["edits"].as_object().unwrap() {
        let result = edit_project(&files, &edit.to_string()).unwrap_or_else(|e| e);
        results.insert(name.clone(), result.into());
    }
    compare(&results, "projects.json");
}

fn compare(results: &BTreeMap<String, Value>, file: &str) {
    let actual = serde_json::to_string_pretty(results).unwrap() + "\n";
    let golden = Path::new(TESTS).join("parity").join(file);
    if std::env::var_os("UPDATE_GOLDEN").is_some() {
        fs::write(&golden, &actual).unwrap();
    }
    assert_eq!(actual, fs::read_to_string(&golden).unwrap());
}
