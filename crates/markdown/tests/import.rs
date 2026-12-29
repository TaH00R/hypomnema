use std::collections::BTreeMap;

use hypomnema_document::{Files, Item, load, new_project};
use hypomnema_markdown::{Notes, import_notes};
use hypomnema_schema::Layout;

fn project() -> Files {
    let layout = Layout {
        content: "course/content".into(),
        simulations: "course/simulations".into(),
        assets: "course/assets".into(),
        ..Layout::default()
    };
    let changes = new_project("w", "Notes", layout).unwrap();
    changes
        .into_iter()
        .map(|c| (c.path, c.source.unwrap()))
        .collect()
}

fn notes(texts: &[(&str, &str)]) -> Notes {
    let texts: BTreeMap<_, _> = texts
        .iter()
        .map(|(p, t)| (p.to_string(), t.to_string()))
        .collect();
    let others = ["docs/img/a.png", "docs/img/unused.png"].map(String::from);
    Notes {
        paths: texts.keys().cloned().chain(others).collect(),
        texts,
        base_url: None,
        seed: "s".into(),
    }
}

fn add(files: &mut Files, notes: &Notes) -> hypomnema_markdown::Import {
    let import = import_notes(files, notes).unwrap();
    for change in &import.changes {
        files.insert(change.path.clone(), change.source.clone().unwrap());
    }
    import
}

fn outline(items: &[Item]) -> Vec<String> {
    let mut lines = Vec::new();
    for item in items {
        assert!(!item.public);
        lines.push(format!("{} {}", item.path, item.title));
        lines.extend(outline(&item.children));
    }
    lines
}

#[test]
fn folders_become_chapters_in_reading_order() {
    let mut files = project();
    let import = add(
        &mut files,
        &notes(&[
            ("docs/10-end.md", ""),
            (
                "docs/2_linear-algebra/01 vectors.md",
                "# Vectors!\n![](../img/a.png)",
            ),
            (
                "docs/2_linear-algebra/README.md",
                "See [v](01%20vectors.md).",
            ),
            ("docs/2_linear-algebra/Vectors.markdown", "x"),
            ("docs/index.md", "# Welcome"),
        ]),
    );
    let project = load(&files).unwrap();
    let a = "course/content/linear-algebra";
    let expected = [
        "course/content/index.page.json Welcome".to_owned(),
        format!("{a} Linear algebra"),
        format!("{a}/readme.page.json README"),
        format!("{a}/vectors.page.json Vectors!"),
        format!("{a}/vectors-2.page.json Vectors"),
        "course/content/end.page.json End".to_owned(),
    ];
    assert_eq!(outline(&project.children), expected);
    assert_eq!(project.issues, []);
    assert_eq!(import.problems, []);
    // Only the one that is shown.
    let copies: Vec<_> = import
        .pictures
        .iter()
        .map(|p| (p.from.as_str(), p.to.as_str()))
        .collect();
    assert_eq!(copies, [("docs/img/a.png", "course/assets/docs/img/a.png")]);
    assert!(files[&format!("{a}/readme.page.json")].contains("page:p_s_2"));
    // The notes are not among the files to write.
    assert!(
        import
            .changes
            .iter()
            .all(|c| c.path == "hypomnema.config.json" || c.path.starts_with("course/"))
    );
}

#[test]
fn a_second_import_replaces_nothing() {
    let mut files = project();
    add(&mut files, &notes(&[("a.md", "one")]));
    let before = files.clone();
    let mut more = notes(&[("a.md", "two")]);
    more.seed = "t".into();
    add(&mut files, &more);
    let page = "course/content/a.page.json";
    assert_eq!(files[page], before[page]);
    let shown = outline(&load(&files).unwrap().children);
    assert_eq!(
        shown,
        [format!("{page} A"), "course/content/a-2.page.json A".into()]
    );
}
