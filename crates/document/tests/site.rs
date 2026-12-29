use hypomnema_document::{Edit, Files, SiteEntry, SitePlan, apply, load, plan_site};
use serde_json::{Value, json};

fn page(id: &str, slug: &str, visibility: &str) -> String {
    json!({"schemaVersion": 1, "id": id, "slug": slug, "title": format!("Title {id}"),
        "visibility": visibility, "blocks": []})
    .to_string()
}

fn module(id: &str, extra: Value) -> String {
    let mut module = json!({"schemaVersion": 1, "id": id, "title": format!("Title {id}")});
    module
        .as_object_mut()
        .unwrap()
        .extend(extra.as_object().unwrap().clone());
    module.to_string()
}

/// Home, Mathematics / Linear algebra / Vectors, Models / Supervised, and private work.
fn tutorial() -> Files {
    let config = json!({"schemaVersion": 1, "id": "w", "title": "ML", "children": ["home", "maths", "models"],
        "site": {"theme": "textbook", "color": "purple", "description": "Learn", "later": 1}});
    [
        ("hypomnema.config.json", config.to_string()),
        ("content/home.page.json", page("home", "home", "public")),
        (
            "content/maths/_module.json",
            module("maths", json!({"color": "blue", "description": "Numbers"})),
        ),
        (
            "content/maths/algebra/_module.json",
            module("algebra", json!({})),
        ),
        (
            "content/maths/algebra/vectors.page.json",
            page("vectors", "vectors", "public"),
        ),
        (
            "content/maths/algebra/secret.page.json",
            page("secret", "secret", "private"),
        ),
        (
            "content/maths/hidden/_module.json",
            module("hidden", json!({"description": "hidden text"})),
        ),
        (
            "content/maths/hidden/x.page.json",
            page("x", "x", "friends"),
        ),
        (
            "content/models/_module.json",
            module("models", json!({"color": "sparkly"})),
        ),
        (
            "content/models/supervised.page.json",
            page("supervised", "supervised", "public"),
        ),
        ("content/about.page.json", page("about", "about", "public")),
    ]
    .map(|(path, text)| (path.to_owned(), text))
    .into()
}

fn urls(plan: &SitePlan) -> Vec<(String, String)> {
    fn collect(entries: &[SiteEntry], into: &mut Vec<(String, String)>) {
        for entry in entries {
            into.push((entry.url.clone(), entry.color.clone()));
            collect(&entry.children, into);
        }
    }
    let mut found = Vec::new();
    collect(&plan.entries, &mut found);
    found
}

fn edit(files: &mut Files, edit: Value) -> Result<usize, String> {
    let edit: Edit = serde_json::from_value(edit).unwrap();
    let changes = apply(files, edit).map_err(|e| e.to_string())?;
    let count = changes.len();
    for change in changes {
        files.insert(change.path, change.source.unwrap());
    }
    Ok(count)
}

#[test]
fn sections_become_addresses_with_their_own_colors() {
    let plan = plan_site(&tutorial()).unwrap();
    assert_eq!(plan.problems, [""; 0]);
    assert_eq!(
        (plan.theme.as_str(), plan.color.as_str()),
        ("textbook", "purple")
    );
    assert_eq!(plan.home.as_ref().unwrap().url, "");
    let expected = [
        ("maths", "blue"),
        ("maths/algebra", "blue"),
        ("maths/algebra/vectors", "blue"),
        ("models", "purple"),
        ("models/supervised", "purple"),
        ("about", "purple"),
    ];
    assert_eq!(
        urls(&plan),
        expected.map(|(u, c)| (u.to_owned(), c.to_owned()))
    );
}

#[test]
fn only_a_page_named_home_opens_the_website() {
    let mut files = tutorial();
    files.insert(
        "content/home.page.json".into(),
        page("home", "welcome", "public"),
    );
    let plan = plan_site(&files).unwrap();
    assert_eq!(plan.home, None);
    assert_eq!(plan.entries[0].url, "welcome");
}

#[test]
fn nothing_private_is_in_the_plan() {
    let plan = serde_json::to_string(&plan_site(&tutorial()).unwrap()).unwrap();
    for private in ["secret", "hidden", "Title x", "/x"] {
        assert!(!plan.contains(private), "{private}");
    }
}

#[test]
fn a_site_without_public_pages_or_with_bad_addresses_is_not_ready() {
    let mut files = tutorial();
    let problems = |files: &Files| plan_site(files).unwrap().problems.join("; ");
    files.insert("content/a.page.json".into(), page("a", "../../x", "public"));
    assert!(problems(&files).contains("not valid"));
    files.insert("content/a.page.json".into(), page("a", "maths", "public"));
    assert!(problems(&files).contains("already used"));
    files.insert(
        "content/a.page.json".into(),
        page("a", "site-files", "public"),
    );
    assert!(problems(&files).contains("already used"));

    files.retain(|path, _| path.ends_with("config.json") || path.contains("secret"));
    assert_eq!(problems(&files), "no page is public yet");
}

#[test]
fn style_and_visibility_edits_change_only_what_they_name() {
    let mut files = tutorial();
    let set = json!({"type": "setSite", "theme": "technical", "color": "green", "description": " New ",
            "layout": "cards", "numbered": false, "authors": "", "logo": ""});
    assert_eq!(edit(&mut files, set), Ok(1));
    assert!(files["hypomnema.config.json"].contains("\"later\": 1"));
    let site = load(&files).unwrap().site;
    assert_eq!(
        (site.theme.as_str(), site.description.as_str()),
        ("technical", "New")
    );
    // The studio needs every field, even those that the file leaves out.
    let project = serde_json::to_value(load(&files).unwrap()).unwrap();
    assert_eq!(project["site"]["layout"], "cards");
    assert_eq!(project["site"]["numbered"], false);
    // What is not used is not written.
    for field in ["\"layout\": \"cards\"", "numbered", "authors", "logo"] {
        assert!(!files["hypomnema.config.json"].contains(field), "{field}");
    }
    let paper = |layout: &str| {
        json!({"type": "setSite", "theme": "textbook", "color": "blue", "description": "",
            "layout": layout, "numbered": true, "authors": " A. Author ", "logo": "logo.svg"})
    };
    assert!(edit(&mut files, paper("../x")).is_err());
    assert_eq!(edit(&mut files, paper("paper")), Ok(1));
    let plan = plan_site(&files).unwrap();
    assert_eq!(
        (plan.layout.as_str(), plan.numbered, plan.authors.as_str()),
        ("paper", true, "A. Author")
    );
    assert_eq!(plan.logo.as_deref(), Some("logo.svg"));

    let describe = |color: Value| {
        json!({"type": "describeModule", "path": "content/maths",
        "description": "", "color": color})
    };
    assert_eq!(edit(&mut files, describe(Value::Null)), Ok(1));
    assert!(!files["content/maths/_module.json"].contains("color"));
    assert!(
        edit(&mut files, describe(json!("url(x)")))
            .unwrap_err()
            .contains("not a known")
    );

    let public =
        |paths: Value, public: bool| json!({"type": "setPublic", "paths": paths, "public": public});
    let secret = "content/maths/algebra/secret.page.json";
    let both = json!([secret, "content/home.page.json"]);
    // Home already was.
    assert_eq!(edit(&mut files, public(both, true)), Ok(1));
    assert!(
        urls(&plan_site(&files).unwrap())
            .iter()
            .any(|(url, _)| url.ends_with("secret"))
    );
    assert_eq!(edit(&mut files, public(json!([secret]), false)), Ok(1));
    assert!(edit(&mut files, public(json!(["content/maths"]), true)).is_err());
}
