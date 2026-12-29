use std::collections::BTreeSet;

use hypomnema_document::{Edit, Files, Item, apply, load, new_project};
use hypomnema_schema::Layout;
use serde_json::{Value, json};

const COURSE: &str = include_str!("../../../tests/fixtures/projects/course.json");

fn course() -> Files {
    let fixture: Value = serde_json::from_str(COURSE).unwrap();
    serde_json::from_value(fixture["files"].clone()).unwrap()
}

fn edit(files: &Files, edit: Value) -> Result<Files, String> {
    let edit: Edit = serde_json::from_value(edit).unwrap();
    let mut after = files.clone();
    for change in apply(files, edit).map_err(|e| e.to_string())? {
        match change.source {
            Some(source) => after.insert(change.path, source),
            None => after.remove(&change.path),
        };
    }
    Ok(after)
}

/// The tree as nested titles, such as `Algebra(Vectors Matrices) Home`.
fn outline(files: &Files) -> String {
    fn write(items: &[Item]) -> String {
        let one = |item: &Item| match item.children.as_slice() {
            [] => item.title.clone(),
            children => format!("{}({})", item.title, write(children)),
        };
        items.iter().map(one).collect::<Vec<_>>().join(" ")
    }
    write(&load(files).unwrap().children)
}

fn changed(before: &Files, after: &Files) -> BTreeSet<String> {
    let paths = before.keys().chain(after.keys());
    let differs = |path: &&String| before.get(*path) != after.get(*path);
    paths.filter(differs).cloned().collect()
}

#[test]
fn listed_items_come_first_and_problems_are_reported() {
    let files = course();
    assert_eq!(
        outline(&files),
        "Algebra(Vectors Matrices) Home broken loose(Other vectors)"
    );
    let issues = load(&files).unwrap().issues;
    let about = |path: &str| {
        let found = issues.iter().filter(|issue| issue.path == path);
        found
            .map(|i| i.message.clone())
            .collect::<Vec<_>>()
            .join(" ")
    };
    assert!(about("content/broken.page.json").contains("invalid source JSON"));
    assert!(about("hypomnema.config.json").contains("1 missing"));
    assert!(about("content/loose/_module.json").contains("no title yet"));
    assert_eq!(issues.len(), 3);
}

#[test]
fn duplicate_ids_and_addresses_are_errors() {
    let mut files = course();
    let copy = files["content/home.page.json"].clone();
    files.insert("content/copy.page.json".into(), copy);
    let issues = load(&files).unwrap().issues;
    let messages: String = issues.into_iter().map(|issue| issue.message).collect();
    assert!(messages.contains("has the same ID, \"p_home\""));
    assert!(messages.contains("has the same address, \"home\""));
}

#[test]
fn every_edit_keeps_unknown_fields_and_other_files() {
    let files = course();
    for step in [
        json!({"type": "newPage", "id": "p_new", "title": "New", "parent": "content/algebra"}),
        json!({"type": "move", "path": "content/algebra", "parent": null, "index": 9}),
        json!({"type": "renameModule", "path": "content/algebra", "title": "X", "id": "x"}),
        json!({"type": "renameProject", "title": "X"}),
    ] {
        let after = edit(&files, step).unwrap();
        assert!(after["hypomnema.config.json"].contains("9007199254740993"));
        assert!(after["hypomnema.config.json"].contains("p_later"));
        assert!(after["content/algebra/_module.json"].contains("\"note\""));
        for other in [
            "content/algebra/sketch.txt",
            "models/train.py",
            "content/broken.page.json",
        ] {
            assert_eq!(after[other], files[other]);
        }
    }
}

#[test]
fn moving_changes_only_what_it_must() {
    let files = course();
    let after = edit(
        &files,
        json!({"type": "move", "path": "content/algebra/vectors.page.json", "parent": null, "index": 1}),
    )
    .unwrap();
    assert_eq!(
        outline(&after),
        "Algebra(Matrices) Vectors Home broken loose(Other vectors)"
    );
    assert!(after["content/vectors.page.json"].contains("9007199254740993"));
    let expected = [
        "content/algebra/_module.json",
        "content/algebra/vectors.page.json",
        "content/vectors.page.json",
        "hypomnema.config.json",
    ];
    assert_eq!(changed(&files, &after), expected.map(String::from).into());

    // A name that is taken gets a number, in the file name and the address.
    let after = edit(
        &files,
        json!({"type": "move", "path": "content/loose/vectors.page.json", "parent": "content/algebra", "index": 0}),
    )
    .unwrap();
    assert!(after["content/algebra/vectors-2.page.json"].contains("\"slug\": \"vectors-2\""));
    assert!(
        load(&after)
            .unwrap()
            .issues
            .iter()
            .all(|i| !i.message.contains("same"))
    );
}

#[test]
fn moving_or_removing_a_chapter_takes_its_whole_folder() {
    let files = edit(
        &course(),
        json!({"type": "renameModule", "path": "content/loose", "title": "Loose", "id": "m_loose"}),
    )
    .unwrap();
    let step =
        json!({"type": "move", "path": "content/algebra", "parent": "content/loose", "index": 0});
    let after = edit(&files, step).unwrap();
    assert_eq!(
        outline(&after),
        "Home broken Loose(Algebra(Vectors Matrices) Other vectors)"
    );
    assert_eq!(after["content/loose/algebra/sketch.txt"], "not ours");
    assert_eq!(after.len(), files.len());

    let after = edit(&files, json!({"type": "remove", "path": "content/algebra"})).unwrap();
    assert_eq!(outline(&after), "Home broken Loose(Other vectors)");
    assert!(!after["hypomnema.config.json"].contains("m_alg"));
    assert!(after.contains_key("models/train.py"));
}

#[test]
fn edits_that_make_no_sense_are_refused() {
    let files = course();
    for (step, message) in [
        (
            json!({"type": "remove", "path": "models/train.py"}),
            "not in this project",
        ),
        (
            json!({"type": "remove", "path": "content"}),
            "not in this project",
        ),
        (
            json!({"type": "remove", "path": "../x"}),
            "not in this project",
        ),
        (
            json!({"type": "newPage", "id": "p_home", "title": "x", "parent": null}),
            "already used",
        ),
        (
            json!({"type": "newPage", "id": "a/b", "title": "x", "parent": null}),
            "not valid",
        ),
        (
            json!({"type": "newPage", "id": "n", "title": " ", "parent": null}),
            "title is empty",
        ),
        (
            json!({"type": "newPage", "id": "n", "title": "x", "parent": "content/loose"}),
            "title first",
        ),
        (
            json!({"type": "move", "path": "content/algebra", "parent": "content/algebra", "index": 0}),
            "into itself",
        ),
        (
            json!({"type": "newPage", "id": "n", "title": "x", "parent": "content/home.page.json"}),
            "not in this",
        ),
    ] {
        let error = edit(&files, step.clone()).unwrap_err();
        assert!(error.contains(message), "{step}: {error}");
    }
}

#[test]
fn titles_become_safe_names() {
    let mut files = Files::new();
    for change in new_project("w", "Notes", Layout::default()).unwrap() {
        files.insert(change.path, change.source.unwrap());
    }
    let long = "word ".repeat(40);
    for (i, (title, name)) in [
        ("Hello, World!", "hello-world"),
        ("hello world", "hello-world-2"),
        ("../../etc", "etc"),
        ("AUX", "aux-page"),
        ("数学 I", "数学-i"),
        ("***", "page"),
        (
            long.as_str(),
            "word-word-word-word-word-word-word-word-word-word-word-word",
        ),
    ]
    .iter()
    .enumerate()
    {
        let step =
            json!({"type": "newPage", "id": format!("p{i}"), "title": title, "parent": null});
        files = edit(&files, step).unwrap();
        let path = format!("content/{name}.page.json");
        assert!(files.contains_key(&path), "{title}: {:?}", files.keys());
    }
    assert_eq!(load(&files).unwrap().issues, []);
}

#[test]
fn unsafe_or_overlapping_folders_are_refused() {
    let with = |content: &str| Layout {
        content: content.into(),
        ..Layout::default()
    };
    for content in [
        "",
        "/abs",
        "a/../..",
        ".git",
        ".github/x",
        "a\\b",
        "assets",
        "Assets/x",
        "nul",
        "a ",
    ] {
        assert!(new_project("w", "T", with(content)).is_err(), "{content:?}");
        let config =
            json!({"schemaVersion": 1, "id": "w", "title": "T", "layout": {"content": content}});
        let files = Files::from([("hypomnema.config.json".into(), config.to_string())]);
        assert!(load(&files).is_err(), "{content:?}");
    }
    assert!(new_project("w", "T", with("course/content")).is_ok());
}

#[test]
fn folders_can_change_and_take_their_files_along() {
    let mut files = course();
    files.insert("assets/a.svg".into(), "<svg/>".into());
    let set = |content: &str, assets: &str| {
        json!({"type": "setFolders", "content": content,
        "simulations": "simulations", "assets": assets})
    };
    let after = edit(&files, set("course/content", "content")).unwrap();
    assert_eq!(outline(&after), outline(&files));
    assert_eq!(after.len(), files.len());
    assert_eq!(after["content/a.svg"], "<svg/>");
    assert_eq!(after["course/content/algebra/sketch.txt"], "not ours");
    assert_eq!(after["models/train.py"], files["models/train.py"]);
    let back = edit(&after, set("content", "assets")).unwrap();
    assert_eq!(outline(&back), outline(&files));
    assert_eq!(
        changed(&files, &back),
        ["hypomnema.config.json".to_owned()].into()
    );

    files.insert("models/home.page.json".into(), "theirs".into());
    let error = edit(&files, set("models", "assets")).unwrap_err();
    assert!(error.contains("already a file"), "{error}");
    assert!(edit(&files, set(".github", "assets")).is_err());
}

#[test]
fn newer_projects_are_not_opened() {
    let config = json!({"schemaVersion": 2, "id": "w", "title": "T"}).to_string();
    let files = Files::from([("hypomnema.config.json".into(), config)]);
    assert!(
        load(&files)
            .unwrap_err()
            .to_string()
            .contains("newer version")
    );
}

#[test]
fn a_large_project_loads_quickly() {
    let mut files = Files::new();
    for change in new_project("w", "Big", Layout::default()).unwrap() {
        files.insert(change.path, change.source.unwrap());
    }
    for chapter in 0..200 {
        let module = json!({"schemaVersion": 1, "id": format!("m{chapter}"), "title": "C"});
        files.insert(
            format!("content/c{chapter}/_module.json"),
            module.to_string(),
        );
        for page in 0..10 {
            let block = |i| {
                json!({"id": format!("b{i}"), "type": "equation", "version": 1,
                "data": {"latex": "x^2", "display": true}})
            };
            let page_json = json!({"schemaVersion": 1, "id": format!("p{chapter}_{page}"), "slug": format!("p{page}"),
                "title": "P", "blocks": (0..5).map(block).collect::<Vec<_>>()});
            files.insert(
                format!("content/c{chapter}/p{page}.page.json"),
                page_json.to_string(),
            );
        }
    }
    let start = std::time::Instant::now();
    assert_eq!(load(&files).unwrap().issues, []);
    // Generous, because tests are not optimized; this only guards against quadratic work.
    assert!(start.elapsed().as_secs() < 5, "{:?}", start.elapsed());
}
