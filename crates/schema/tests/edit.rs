use hypomnema_schema::{
    BlockEdit, IssueKind, Severity, join_page, parse_page, split_page, to_canonical_json,
    validate_page,
};
use serde_json::{Value, json};

const UNKNOWN_BLOCK: &str = include_str!("../../../tests/fixtures/pages/unknown-block.page.json");

fn unchanged(source: &str) -> BlockEdit {
    let block: Value = serde_json::from_str(source).unwrap();
    serde_json::from_value(json!({
        "source": source, "id": block["id"], "type": block["type"], "data": null
    }))
    .unwrap()
}

#[test]
fn split_then_join_changes_nothing() {
    let parts = split_page(UNKNOWN_BLOCK).unwrap();
    let edits = parts.blocks.iter().map(|b| unchanged(b)).collect();
    let page = join_page(&parts.page, "From the future", edits).unwrap();
    assert_eq!(to_canonical_json(&page).unwrap(), UNKNOWN_BLOCK);
}

#[test]
fn edits_keep_fields_they_do_not_name() {
    let source = r#"{"id":"b_1","type":"heading","version":1,"note":9007199254740993,
        "data":{"level":2,"text":[],"future":[1]}}"#;
    let edit = serde_json::from_value(json!({
        "source": source, "id": "b_2", "type": "paragraph",
        "data": {"text": [{"text": "hi"}], "level": null}
    }))
    .unwrap();
    let page = split_page(UNKNOWN_BLOCK).unwrap().page;
    let page = join_page(&page, "T", vec![edit]).unwrap();
    assert_eq!(
        serde_json::to_value(&page.blocks[0]).unwrap(),
        json!({"id": "b_2", "type": "paragraph", "version": 1, "note": 9007199254740993_u64,
            "data": {"text": [{"text": "hi"}], "future": [1]}})
    );
}

#[test]
fn text_blocks_are_validated() {
    let kinds = |kind: &str, data: Value| {
        let source = json!({"schemaVersion": 1, "id": "p", "title": "T", "slug": "t", "blocks": [
            {"id": "b", "type": kind, "version": 1, "data": data}
        ]});
        validate_page(&parse_page(&source.to_string()).unwrap())
    };
    let good = json!([{"text": "a"}, {"text": "b", "marks": [{"type": "bold"}]}]);
    assert_eq!(kinds("paragraph", json!({"text": good})), []);
    assert_eq!(kinds("heading", json!({"text": good, "level": 2})), []);
    assert_eq!(kinds("heading", json!({"text": [], "level": 1})).len(), 1);
    for bad in [
        json!("a"),
        json!([{}]),
        json!([{"text": "a", "marks": "bold"}]),
        json!([{"text": "a", "marks": [{}]}]),
    ] {
        assert_eq!(
            kinds("paragraph", json!({"text": bad}))[0].severity,
            Severity::Error
        );
    }
    let issues = kinds(
        "paragraph",
        json!({"text": [{"text": "a", "marks": [{"type": "glow"}]}]}),
    );
    assert_eq!(issues[0].severity, Severity::Warning);
    assert_eq!(
        issues[0].kind,
        IssueKind::UnknownMark {
            mark: "glow".into()
        }
    );
}
