use hypomnema_schema::{
    IssueKind, Page, Severity, Status, Visibility, is_valid_link, parse_page, to_canonical_json,
    validate_page,
};
use serde_json::json;

const LINEAR_MODEL: &str = include_str!("../../../tests/fixtures/pages/linear-model.page.json");
const ALL_BLOCKS: &str = include_str!("../../../tests/fixtures/pages/all-blocks.page.json");
const UNKNOWN_BLOCK: &str = include_str!("../../../tests/fixtures/pages/unknown-block.page.json");

fn page_with_blocks(blocks: serde_json::Value) -> Page {
    serde_json::from_value(json!({
        "schemaVersion": 1, "id": "p_1", "title": "T", "slug": "t", "blocks": blocks
    }))
    .unwrap()
}

fn issue_kinds(page: &Page) -> Vec<IssueKind> {
    validate_page(page).into_iter().map(|i| i.kind).collect()
}

#[test]
fn canonical_fixtures_round_trip_byte_for_byte() {
    for source in [LINEAR_MODEL, ALL_BLOCKS, UNKNOWN_BLOCK] {
        let page = parse_page(source).unwrap();
        assert_eq!(to_canonical_json(&page).unwrap(), source);
    }
}

#[test]
fn canonical_form_ignores_key_order_and_float_spelling() {
    let a = json!({"b": 1.0, "a": [-0.0, 0.5, 1e300]});
    let b = json!({"a": [0, 0.5, 1e300], "b": 1});
    assert_eq!(
        to_canonical_json(&a).unwrap(),
        to_canonical_json(&b).unwrap()
    );
}

#[test]
fn large_floats_match_what_javascript_prints() {
    for (float, javascript) in [
        ("1e16", "10000000000000000"),
        ("-1e16", "-10000000000000000"),
        ("1152921504606846976.0", "1152921504606847000"),
        ("1e19", "10000000000000000000"),
        ("1e20", "100000000000000000000"),
        ("1e21", "1e+21"),
    ] {
        let canonical = |text: &str| {
            to_canonical_json(&serde_json::from_str::<serde_json::Value>(text).unwrap()).unwrap()
        };
        assert_eq!(canonical(float), canonical(javascript), "{float}");
    }
}

#[test]
fn parsing_does_not_change_the_last_bit_of_a_number() {
    for text in ["0.20166448829695582", "-1.1119858850822177e+61"] {
        let value: serde_json::Value = serde_json::from_str(text).unwrap();
        assert_eq!(to_canonical_json(&value).unwrap().trim_end(), text);
    }
}

#[test]
fn unknown_visibility_and_status_are_kept_and_never_public() {
    for value in [json!("unlisted"), json!(null), json!({"groups": ["a"]})] {
        let source = json!({
            "schemaVersion": 1, "id": "p_1", "title": "T", "slug": "t", "blocks": [],
            "visibility": value, "status": value
        });
        let page = parse_page(&source.to_string()).unwrap();
        assert!(!page.visibility.is_public());
        assert_eq!(page.status, Status::Other(value.clone()));
        assert_eq!(serde_json::to_value(&page).unwrap(), source);
        let issues = validate_page(&page);
        assert!(issues.iter().all(|i| i.severity == Severity::Warning));
        assert_eq!(issues.len(), 2);
    }
}

#[test]
fn valid_page_has_no_issues() {
    assert_eq!(validate_page(&parse_page(LINEAR_MODEL).unwrap()), []);
    assert_eq!(validate_page(&parse_page(ALL_BLOCKS).unwrap()), []);
}

#[test]
fn unknown_block_is_only_a_warning() {
    let issues = validate_page(&parse_page(UNKNOWN_BLOCK).unwrap());
    assert_eq!(issues.len(), 1);
    assert_eq!(issues[0].severity, Severity::Warning);
    assert_eq!(issues[0].block_index, Some(1));
}

#[test]
fn newer_block_version_is_not_checked_against_old_rules() {
    let page = page_with_blocks(json!([
        {"id": "b_1", "type": "equation", "version": 2, "data": {"mathml": "<math/>"}}
    ]));
    let issues = validate_page(&page);
    assert_eq!(issues.len(), 1);
    assert_eq!(issues[0].severity, Severity::Warning);
}

#[test]
fn missing_visibility_means_private() {
    assert_eq!(page_with_blocks(json!([])).visibility, Visibility::Private);
}

#[test]
fn reports_page_problems() {
    let mut page = page_with_blocks(json!([]));
    page.schema_version = 2;
    page.id = "../escape".into();
    page.title = "  ".into();
    page.slug = "a/../b".into();
    assert_eq!(
        issue_kinds(&page),
        [
            IssueKind::UnsupportedPageVersion {
                found: 2,
                supported: 1
            },
            IssueKind::InvalidId {
                id: "../escape".into()
            },
            IssueKind::EmptyTitle,
            IssueKind::InvalidSlug {
                slug: "a/../b".into()
            },
        ]
    );
}

#[test]
fn reports_block_problems() {
    let page = page_with_blocks(json!([
        {"id": "b_1", "type": "equation", "version": 1, "data": {"latex": "x", "display": true}},
        {"id": "b_1", "type": "equation", "version": 1, "data": {"display": true, "label": 3}},
        {"id": "b_2", "type": "equation", "version": 0, "data": null}
    ]));
    assert_eq!(
        issue_kinds(&page),
        [
            IssueKind::DuplicateBlockId { id: "b_1".into() },
            IssueKind::InvalidField {
                field: "latex",
                expected: "text"
            },
            IssueKind::InvalidField {
                field: "label",
                expected: "text"
            },
            IssueKind::InvalidBlockVersion,
        ]
    );
}

#[test]
fn slugs_allow_unicode_but_not_separators() {
    let mut page = page_with_blocks(json!([]));
    for (slug, valid) in [
        ("vectors-2", true),
        ("数学", true),
        ("", false),
        ("-a", false),
        ("a--b", false),
        ("Vectors", false),
        ("a b", false),
    ] {
        page.slug = slug.into();
        assert_eq!(validate_page(&page).is_empty(), valid, "slug {slug:?}");
    }
}

#[test]
fn links_lead_only_to_the_web_mail_or_a_page() {
    for good in [
        "https://a.b/c?d#e",
        "HTTP://a.b",
        "mailto:a@b.c",
        "page:p_1",
    ] {
        assert!(is_valid_link(good), "{good}");
    }
    for bad in [
        "",
        "a.b",
        "javascript:alert(1)",
        "java\nscript:alert(1)",
        " https://a.b",
        "data:text/html,x",
        "https:a.b",
        "https://",
        "page:",
        "page:../x",
        "file:///etc",
        "//a.b",
        "mailto:",
    ] {
        assert!(!is_valid_link(bad), "{bad:?}");
    }
}

#[test]
fn malformed_lists_tables_and_boxes_are_reported() {
    let text = json!([{"text": "x"}]);
    let link = json!([{"text": "x", "marks": [{"type": "link", "href": "javascript:1"}]}]);
    for (kind, data, field) in [
        ("list", json!({"style": "round", "items": []}), "style"),
        ("list", json!({"style": "bullet"}), "items"),
        (
            "list",
            json!({"style": "check", "items": [{"text": text, "checked": 1}]}),
            "checked",
        ),
        (
            "list",
            json!({"style": "bullet", "items": [{"text": text, "list": {"style": "bullet"}}]}),
            "items",
        ),
        (
            "table",
            json!({"header": true, "rows": [[text], [text, text]]}),
            "rows",
        ),
        ("table", json!({"header": true, "rows": []}), "rows"),
        (
            "table",
            json!({"header": true, "rows": [[text]], "align": ["up"]}),
            "align",
        ),
        ("table", json!({"header": true, "rows": [[link]]}), "href"),
        ("callout", json!({"kind": "shout", "text": text}), "kind"),
        ("code", json!({"language": "c"}), "code"),
        ("quote", json!({}), "text"),
        ("image", json!({"file": "../x.png", "alt": ""}), "file"),
        ("image", json!({"file": "x.html", "alt": ""}), "file"),
        ("image", json!({"file": "x.png"}), "alt"),
        ("video", json!({"title": "", "file": "a.mov"}), "file"),
        ("video", json!({"title": "", "file": "../a.mp4"}), "file"),
        (
            "video",
            json!({"title": "", "file": "a.mp4", "url": "https://a.example"}),
            "file",
        ),
        ("video", json!({"title": "", "url": "page:p"}), "url"),
        ("video", json!({"title": "", "url": "javascript:x"}), "url"),
        ("video", json!({"url": "https://youtu.be/x"}), "title"),
        ("simulation", json!({}), "controls"),
        ("simulation", json!({"controls": [], "curves": []}), "from"),
        (
            "simulation",
            json!({"controls": [], "steps": {"count": 1}}),
            "steps",
        ),
        (
            "simulation",
            json!({"controls": [{"name": "a", "label": "A", "value": "1", "min": 0, "max": 2}]}),
            "controls",
        ),
        (
            "image",
            json!({"file": "x.png", "alt": "", "size": "huge"}),
            "size",
        ),
        (
            "image",
            json!({"file": "x.png", "alt": "", "width": 0}),
            "width",
        ),
    ] {
        let page = page_with_blocks(json!([{"id": "b", "type": kind, "version": 1, "data": data}]));
        let kinds = issue_kinds(&page);
        let found = matches!(kinds[..], [IssueKind::InvalidField { field: f, .. }] if f == field);
        assert!(found, "{kind} {field}: {kinds:?}");
    }
}
