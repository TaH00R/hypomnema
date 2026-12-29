use std::collections::HashSet;

use serde::Serialize;
use serde_json::Value;

use crate::{Block, PAGE_SCHEMA_VERSION, Page, Status, Visibility, is_safe_path};

#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "schema.ts"))]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Error,
    Warning,
}

#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "schema.ts"))]
#[derive(Debug, Clone, PartialEq, Eq, Serialize, thiserror::Error)]
#[serde(tag = "code", rename_all = "camelCase")]
pub enum IssueKind {
    #[error("page schema version {found} is not supported (this engine supports {supported})")]
    UnsupportedPageVersion { found: u32, supported: u32 },
    #[error("ID {id:?} must be 1-64 letters, digits, '_' or '-'")]
    InvalidId { id: String },
    #[error("slug {slug:?} must be lowercase words separated by single hyphens")]
    InvalidSlug { slug: String },
    #[error("page title is empty")]
    EmptyTitle,
    #[error("visibility {value} is not known; it is preserved and the page is treated as private")]
    UnknownVisibility { value: Value },
    #[error("status {value} is not known; it is preserved")]
    UnknownStatus { value: Value },
    #[error("ID {id:?} is used by more than one block")]
    DuplicateBlockId { id: String },
    #[error("block versions start at 1")]
    InvalidBlockVersion,
    #[error("unknown block type {kind:?}; it is preserved but cannot be edited or rendered")]
    UnknownBlockType { kind: String },
    #[error("{kind:?} block version {found} is newer than supported version {supported}")]
    NewerBlockVersion {
        kind: String,
        found: u32,
        supported: u32,
    },
    #[error("unknown text style {mark:?}; it is preserved but cannot be edited or rendered")]
    UnknownMark { mark: String },
    #[error("field {field:?} is missing or is not {expected}")]
    InvalidField {
        field: &'static str,
        expected: &'static str,
    },
}

#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "schema.ts"))]
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    pub severity: Severity,
    /// Position of the affected block, or `None` for the page itself. An index is used
    /// because the block's ID may be the thing that is wrong.
    pub block_index: Option<usize>,
    pub kind: IssueKind,
    /// Readable English text for `kind`.
    pub message: String,
}

impl Issue {
    fn new(severity: Severity, block_index: Option<usize>, kind: IssueKind) -> Self {
        Self {
            severity,
            block_index,
            message: kind.to_string(),
            kind,
        }
    }
}

/// Returns every problem found, in document order.
pub fn validate_page(page: &Page) -> Vec<Issue> {
    let mut issues = Vec::new();
    let mut page_error = |kind| {
        issues.push(Issue::new(Severity::Error, None, kind));
    };

    if page.schema_version != PAGE_SCHEMA_VERSION {
        page_error(IssueKind::UnsupportedPageVersion {
            found: page.schema_version,
            supported: PAGE_SCHEMA_VERSION,
        });
    }
    if !is_valid_id(&page.id) {
        page_error(IssueKind::InvalidId {
            id: page.id.clone(),
        });
    }
    if page.title.trim().is_empty() {
        page_error(IssueKind::EmptyTitle);
    }
    if !is_valid_slug(&page.slug) {
        page_error(IssueKind::InvalidSlug {
            slug: page.slug.clone(),
        });
    }

    let mut page_warning = |kind| {
        issues.push(Issue::new(Severity::Warning, None, kind));
    };
    if let Visibility::Other(value) = &page.visibility {
        page_warning(IssueKind::UnknownVisibility {
            value: value.clone(),
        });
    }
    if let Status::Other(value) = &page.status {
        page_warning(IssueKind::UnknownStatus {
            value: value.clone(),
        });
    }

    let mut seen = HashSet::new();
    for (index, block) in page.blocks.iter().enumerate() {
        let mut push = |severity, kind| {
            issues.push(Issue::new(severity, Some(index), kind));
        };
        if !is_valid_id(&block.id) {
            push(
                Severity::Error,
                IssueKind::InvalidId {
                    id: block.id.clone(),
                },
            );
        }
        if !seen.insert(block.id.as_str()) {
            push(
                Severity::Error,
                IssueKind::DuplicateBlockId {
                    id: block.id.clone(),
                },
            );
        }
        validate_content(block, &mut push);
    }
    issues
}

/// Newest supported version of each block type. Grows into the block registry (PLAN.md, Phase 2).
fn supported_version(kind: &str) -> Option<u32> {
    match kind {
        "paragraph" | "heading" | "equation" | "list" | "code" | "table" | "quote" | "callout"
        | "divider" | "image" | "video" | "simulation" => Some(1),
        _ => None,
    }
}

fn validate_content(block: &Block, push: &mut impl FnMut(Severity, IssueKind)) {
    if block.version == 0 {
        push(Severity::Error, IssueKind::InvalidBlockVersion);
        return;
    }
    let kind = &block.kind;
    let Some(supported) = supported_version(kind) else {
        push(
            Severity::Warning,
            IssueKind::UnknownBlockType { kind: kind.clone() },
        );
        return;
    };
    if block.version > supported {
        push(
            Severity::Warning,
            IssueKind::NewerBlockVersion {
                kind: kind.clone(),
                found: block.version,
                supported,
            },
        );
        return;
    }

    let data = &block.data;
    let mut require = |field, expected, valid: bool| {
        if !valid {
            push(Severity::Error, IssueKind::InvalidField { field, expected });
        }
    };
    match kind.as_str() {
        "equation" => {
            require("latex", "text", data["latex"].is_string());
            require("display", "true or false", data["display"].is_boolean());
            let label = data.get("label");
            require("label", "text", label.is_none_or(|l| l.is_string()));
        }
        "heading" => {
            // The page title is the only level 1 heading.
            let level = data["level"].as_u64();
            let valid = level.is_some_and(|l| (2..=6).contains(&l));
            require("level", "a number from 2 to 6", valid);
            validate_text(&data["text"], push);
        }
        "paragraph" | "quote" => validate_text(&data["text"], push),
        "callout" => {
            let known = data["kind"].as_str().is_some_and(|k| CALLOUTS.contains(&k));
            require("kind", "a known kind of box", known);
            let title = data.get("title");
            require("title", "text", title.is_none_or(|t| t.is_string()));
            validate_text(&data["text"], push);
        }
        "code" => {
            require("code", "text", data["code"].is_string());
            let language = data.get("language");
            require("language", "text", language.is_none_or(|l| l.is_string()));
        }
        "image" => {
            let file = data["file"].as_str().is_some_and(is_image_file);
            require("file", "an image in the assets folder", file);
            require("alt", "text", data["alt"].is_string());
            let caption = data.get("caption");
            require("caption", "text", caption.is_none_or(|c| c.is_string()));
            let size = data.get("size");
            let known = |s: &serde_json::Value| s == "small" || s == "medium";
            require("size", "small or medium", size.is_none_or(known));
            for field in ["width", "height"] {
                let size = data.get(field);
                let valid = size.is_none_or(|s| s.as_u64().is_some_and(|s| s > 0));
                require(field, "a whole number above 0", valid);
            }
        }
        "video" => {
            // A file among the assets, or a link to a video elsewhere, or not chosen yet.
            let (file, url) = (data.get("file"), data.get("url"));
            let is_file = file.is_none_or(|f| f.as_str().is_some_and(is_video_file));
            let one = file.is_none() || url.is_none();
            require(
                "file",
                "a video in the assets folder, or a link",
                is_file && one,
            );
            let web = |u: &Value| {
                u.as_str()
                    .is_some_and(|u| is_valid_link(u) && u.to_ascii_lowercase().starts_with("http"))
            };
            require("url", "a web address", url.is_none_or(web));
            require("title", "text", data["title"].is_string());
            let caption = data.get("caption");
            require("caption", "text", caption.is_none_or(|c| c.is_string()));
            for field in ["width", "height"] {
                let size = data.get(field);
                let valid = size.is_none_or(|s| s.as_u64().is_some_and(|s| s > 0));
                require(field, "a whole number above 0", valid);
            }
        }
        "list" => validate_list(data, push),
        "table" => validate_table(data, push),
        "simulation" => validate_simulation(data, push),
        _ => {}
    }
}

/// What a box can be. The names are part of the format.
pub const CALLOUTS: [&str; 7] = [
    "note",
    "tip",
    "warning",
    "definition",
    "theorem",
    "proof",
    "example",
];

fn validate_list(list: &Value, push: &mut impl FnMut(Severity, IssueKind)) {
    let mut require = |field, expected, valid: bool| {
        if !valid {
            push(Severity::Error, IssueKind::InvalidField { field, expected });
        }
    };
    let style = list["style"].as_str().unwrap_or_default();
    let known = ["bullet", "number", "check"].contains(&style);
    require("style", "\"bullet\", \"number\" or \"check\"", known);
    let start = list.get("start");
    require("start", "a whole number", start.is_none_or(|s| s.is_u64()));
    let items = list["items"].as_array();
    require("items", "a list", items.is_some());
    for item in items.into_iter().flatten() {
        let checked = item.get("checked").is_none_or(|c| c.is_boolean());
        if !checked {
            let (field, expected) = ("checked", "true or false");
            push(Severity::Error, IssueKind::InvalidField { field, expected });
        }
        validate_text(&item["text"], push);
        if let Some(inner) = item.get("list") {
            validate_list(inner, push);
        }
    }
}

fn validate_table(table: &Value, push: &mut impl FnMut(Severity, IssueKind)) {
    let mut require = |field, expected, valid: bool| {
        if !valid {
            push(Severity::Error, IssueKind::InvalidField { field, expected });
        }
    };
    require("header", "true or false", table["header"].is_boolean());
    let rows: Option<Vec<&Vec<Value>>> = table["rows"]
        .as_array()
        .and_then(|rows| rows.iter().map(Value::as_array).collect());
    let rows = rows.unwrap_or_default();
    let width = rows.first().map_or(0, |row| row.len());
    let even = width > 0 && rows.iter().all(|row| row.len() == width);
    require("rows", "a list of rows with the same number of cells", even);
    let align = table.get("align").is_none_or(|align| {
        let known = |a: &Value| a.is_null() || ["left", "center", "right"].iter().any(|k| a == k);
        align.as_array().is_some_and(|all| all.iter().all(known))
    });
    require(
        "align",
        "a list of \"left\", \"center\", \"right\" or null",
        align,
    );
    for cell in rows.into_iter().flatten() {
        validate_text(cell, push);
    }
}

/// Only the shape. Whether the formulas work is known when it runs, and is shown there.
fn validate_simulation(data: &Value, push: &mut impl FnMut(Severity, IssueKind)) {
    let mut require = |field, expected, valid: bool| {
        if !valid {
            push(Severity::Error, IssueKind::InvalidField { field, expected });
        }
    };
    let texts = |item: &Value, fields: &[&str]| fields.iter().all(|f| item[*f].is_string());
    let all = |list: &Value, texts_of: &[&str], numbers: &[&str]| {
        let valid = |item: &Value| {
            texts(item, texts_of) && numbers.iter().all(|field| item[*field].is_number())
        };
        list.as_array().is_some_and(|items| items.iter().all(valid))
    };
    for field in ["title", "note", "function"] {
        let text = data.get(field);
        require(field, "text", text.is_none_or(|text| text.is_string()));
    }
    let controls = all(
        &data["controls"],
        &["name", "label"],
        &["value", "min", "max"],
    );
    require("controls", "a list of numbers with their limits", controls);
    if let Some(curves) = data.get("curves") {
        let valid = all(curves, &["label", "formula"], &[]);
        require("curves", "a list of formulas with labels", valid);
        let has_axis = data["from"].is_number() && data["to"].is_number();
        require("from", "the start and end of the axis", has_axis);
    }
    if let Some(steps) = data.get("steps") {
        let point = steps.get("point");
        let results = steps.get("results");
        let valid = steps["count"].is_u64()
            && all(&steps["values"], &["name", "start", "next"], &[])
            && results.is_none_or(|results| all(results, &["label", "formula"], &[]))
            && point.is_none_or(|point| texts(point, &["x", "y"]));
        require("steps", "a repeated calculation", valid);
    }
}

/// A path below the assets folder, of a kind that browsers show as a picture.
pub fn is_image_file(path: &str) -> bool {
    is_asset(path, &["png", "jpg", "jpeg", "gif", "webp", "svg"])
}

/// A path below the assets folder, of a kind that all current browsers play.
pub fn is_video_file(path: &str) -> bool {
    is_asset(path, &["mp4", "webm"])
}

fn is_asset(path: &str, kinds: &[&str]) -> bool {
    let kind = path.rsplit_once('.').map(|(_, kind)| kind.to_lowercase());
    is_safe_path(path) && kind.is_some_and(|kind| kinds.contains(&kind.as_str()))
}

/// Where a link may lead: the web, an e-mail address, or `page:` and the ID of a page in the
/// same project. Everything else, such as `javascript:`, is refused.
pub fn is_valid_link(href: &str) -> bool {
    if href.contains(|c: char| c.is_control() || c.is_whitespace()) {
        return false;
    }
    match href.split_once(':') {
        Some(("page", id)) => is_valid_id(id),
        Some((scheme, rest)) => {
            let scheme = scheme.to_ascii_lowercase();
            let web = scheme == "http" || scheme == "https";
            web && rest.len() > 2 && rest.starts_with("//")
                || scheme == "mailto" && !rest.is_empty()
        }
        None => false,
    }
}

/// Styles a run of text can have. See D8 in `docs/DECISIONS.md`.
/// The text of a `math` run is LaTeX.
const MARKS: [&str; 6] = ["bold", "code", "italic", "link", "math", "strike"];

fn validate_text(text: &Value, push: &mut impl FnMut(Severity, IssueKind)) {
    fn marks(run: &Value) -> Option<Vec<(String, &Value)>> {
        let Some(marks) = run.get("marks") else {
            return Some(Vec::new());
        };
        let marks = marks.as_array()?.iter();
        marks
            .map(|mark| Some((mark["type"].as_str()?.to_owned(), &mark["href"])))
            .collect()
    }
    let runs: Option<Vec<_>> = text.as_array().and_then(|runs| {
        runs.iter()
            .map(|run| marks(run).filter(|_| run["text"].is_string()))
            .collect()
    });
    let Some(runs) = runs else {
        let (field, expected) = ("text", "a list of text runs");
        push(Severity::Error, IssueKind::InvalidField { field, expected });
        return;
    };
    for (mark, href) in runs.into_iter().flatten() {
        if mark == "link" && !href.as_str().is_some_and(is_valid_link) {
            let (field, expected) = ("href", "a web address, an e-mail address or a page");
            push(Severity::Error, IssueKind::InvalidField { field, expected });
        }
        if !MARKS.contains(&mark.as_str()) {
            push(Severity::Warning, IssueKind::UnknownMark { mark });
        }
    }
}

pub fn is_valid_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

pub fn is_valid_slug(slug: &str) -> bool {
    slug.split('-').all(|word| {
        !word.is_empty()
            && word
                .chars()
                .all(|c| c.is_alphanumeric() && !c.is_uppercase())
    })
}
