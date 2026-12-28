use hypomnema_schema::{
    IssueKind, Page, Severity, Visibility, parse_page, to_canonical_json, validate_page,
};
use serde_json::json;

const LINEAR_MODEL: &str = include_str!("../../../tests/fixtures/pages/linear-model.page.json");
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
    for source in [LINEAR_MODEL, UNKNOWN_BLOCK] {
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
fn valid_page_has_no_issues() {
    assert_eq!(validate_page(&parse_page(LINEAR_MODEL).unwrap()), []);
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
