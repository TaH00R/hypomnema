use std::collections::HashSet;

use serde::Serialize;
use serde_json::Value;

use crate::{Block, PAGE_SCHEMA_VERSION, Page, Status, Visibility};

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
        "paragraph" | "heading" | "equation" => Some(1),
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
        "paragraph" => validate_text(&data["text"], push),
        _ => {}
    }
}

/// Styles a run of text can have. See D8 in `docs/DECISIONS.md`.
/// The text of a `math` run is LaTeX.
const MARKS: [&str; 5] = ["bold", "code", "italic", "math", "strike"];

fn validate_text(text: &Value, push: &mut impl FnMut(Severity, IssueKind)) {
    let marks = |run: &Value| match run.get("marks") {
        None => Some(Vec::new()),
        Some(marks) => marks
            .as_array()?
            .iter()
            .map(|mark| mark["type"].as_str().map(str::to_owned))
            .collect(),
    };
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
    for mark in runs.into_iter().flatten() {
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
