use hypomnema_document::{FolderKind, Repository, suggest_layout};

fn folders(paths: &[&str]) -> Vec<(String, FolderKind)> {
    let suggestion = suggest_layout(paths);
    suggestion
        .folders
        .into_iter()
        .map(|f| (f.path, f.kind))
        .collect()
}

#[test]
fn an_empty_repository_gets_the_standard_folders() {
    for paths in [
        &[][..],
        &[
            "README.md",
            "LICENSE",
            ".gitignore",
            ".github/workflows/x.yml",
        ],
    ] {
        let suggestion = suggest_layout(paths);
        assert_eq!(suggestion.repository, Repository::Empty);
        assert_eq!(suggestion.layout.content, "content");
        assert_eq!(suggestion.notes, [""; 0]);
    }
}

#[test]
fn an_existing_project_is_recognised() {
    let paths = [
        "hypomnema.config.json",
        "course/content/a.page.json",
        "src/main.py",
    ];
    assert_eq!(suggest_layout(&paths).repository, Repository::Project);
}

#[test]
fn a_code_repository_keeps_its_folders() {
    let paths = [
        "README.md",
        "requirements.txt",
        "notebooks/a.ipynb",
        "notebooks/plot.png",
        "notebooks/b.png",
        "src/models/linear.py",
        "src/data.csv",
        "data/train.csv",
        "node_modules/x/index.js",
    ];
    let suggestion = suggest_layout(&paths);
    assert_eq!(suggestion.repository, Repository::Existing);
    assert_eq!(suggestion.layout.content, "course/content");
    assert_eq!(suggestion.layout.assets, "course/assets");
    assert_eq!(suggestion.notes, [""; 0]);
    assert_eq!(
        folders(&paths),
        [
            ("data".into(), FolderKind::Data),
            ("notebooks".into(), FolderKind::Notebooks),
            ("src".into(), FolderKind::Code),
        ]
    );
}

#[test]
fn a_notes_repository_offers_its_notes() {
    let paths = [
        "README.md",
        "notes/calculus.md",
        "notes/README.md",
        "notes/fig.svg",
        "todo.md",
    ];
    let suggestion = suggest_layout(&paths);
    assert_eq!(suggestion.repository, Repository::Existing);
    assert_eq!(suggestion.notes, ["notes/calculus.md", "todo.md"]);
    assert_eq!(suggestion.readmes, ["README.md", "notes/README.md"]);
    assert_eq!(folders(&paths), [("notes".into(), FolderKind::Notes)]);
}

#[test]
fn a_taken_folder_name_is_not_reused() {
    let content = |paths: &[&str]| suggest_layout(paths).layout.content;
    assert_eq!(content(&["Course/x.py"]), "lessons/content");
    assert_eq!(
        content(&["course/x.py", "lessons/y", "hypomnema/z"]),
        "hypomnema-2/content"
    );
}
