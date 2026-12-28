use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::{Block, Page, SchemaError, parse_page, to_canonical_json};

/// A page taken apart for editing. Every part is JSON text, because parsing it in
/// JavaScript would round integers beyond 2^53.
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "schema.ts"))]
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PageParts {
    /// The page without its blocks.
    pub page: String,
    pub blocks: Vec<String>,
}

/// One block as the editor wants it saved.
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "schema.ts"))]
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct BlockEdit {
    /// The block's original text, or `None` for a new block.
    pub source: Option<String>,
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    /// Data fields to set; `null` removes a field. Fields not named here are kept.
    /// `None` leaves the data alone.
    pub data: Option<Map<String, Value>>,
}

pub fn split_page(source: &str) -> Result<PageParts, SchemaError> {
    let mut page = parse_page(source)?;
    let blocks = std::mem::take(&mut page.blocks);
    Ok(PageParts {
        page: to_canonical_json(&page)?,
        blocks: blocks
            .iter()
            .map(serde_json::to_string)
            .collect::<Result<_, _>>()?,
    })
}

/// Reassembles a page from [`split_page`] parts and the editor's changes.
pub fn join_page(page: &str, title: &str, edits: Vec<BlockEdit>) -> Result<Page, SchemaError> {
    let mut page = parse_page(page)?;
    page.title = title.to_owned();
    page.blocks = edits
        .into_iter()
        .map(apply_edit)
        .collect::<Result<_, _>>()?;
    Ok(page)
}

fn apply_edit(edit: BlockEdit) -> Result<Block, SchemaError> {
    let mut block = match &edit.source {
        Some(source) => serde_json::from_str(source)?,
        None => Block {
            id: String::new(),
            kind: String::new(),
            version: 1,
            data: Value::Object(Map::new()),
            extra: Map::new(),
        },
    };
    block.id = edit.id;
    block.kind = edit.kind;
    if let (Some(changes), Value::Object(data)) = (edit.data, &mut block.data) {
        for (field, value) in changes {
            if value.is_null() {
                data.remove(&field);
            } else {
                data.insert(field, value);
            }
        }
    }
    Ok(block)
}
