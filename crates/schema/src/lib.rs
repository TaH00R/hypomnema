//! The portable HYPOMNEMA source format.
//!
//! This crate performs no I/O. See `docs/DECISIONS.md` (D1-D5) for the rules it implements.

mod canonical;
mod edit;
mod model;
mod project;
mod validate;

pub use canonical::to_canonical_json;
pub use edit::{BlockEdit, PageParts, join_page, split_page};
pub use model::{Block, Page, Status, Visibility};
pub use project::{COLORS, LAYOUTS, Layout, Module, ProjectConfig, Site, THEMES, is_safe_path};
pub use validate::{
    Issue, IssueKind, Severity, is_image_file, is_valid_id, is_valid_link, is_valid_slug,
    validate_page,
};

/// Newest page format this engine understands.
pub const PAGE_SCHEMA_VERSION: u32 = 1;

/// Newest project and module format this engine understands.
pub const PROJECT_SCHEMA_VERSION: u32 = 1;

#[derive(Debug, thiserror::Error)]
pub enum SchemaError {
    #[error("invalid source JSON: {0}")]
    Json(#[from] serde_json::Error),
}

/// Parses a page. Semantic problems are reported separately by [`validate_page`],
/// so a page with mistakes can still be opened and repaired.
pub fn parse_page(source: &str) -> Result<Page, SchemaError> {
    Ok(serde_json::from_str(source)?)
}
