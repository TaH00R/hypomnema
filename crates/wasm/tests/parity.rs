//! Records what native Rust produces for every parity input. `packages/core/tests` compares
//! the browser against the same file. Run with `UPDATE_GOLDEN=1` to rewrite it.

use std::{collections::BTreeMap, fs, path::Path};

use hypomnema_wasm::{canonicalize_page, page_issues};
use serde_json::{Value, json};

#[test]
fn native_output_matches_golden_file() {
    let tests = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests");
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
    let actual = serde_json::to_string_pretty(&results).unwrap() + "\n";
    let golden = tests.join("parity/expected.json");
    if std::env::var_os("UPDATE_GOLDEN").is_some() {
        fs::write(&golden, &actual).unwrap();
    }
    assert_eq!(actual, fs::read_to_string(&golden).unwrap());
}
