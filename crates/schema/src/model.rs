use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "schema.ts"))]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    pub schema_version: u32,
    pub id: String,
    pub title: String,
    pub slug: String,
    #[serde(default)]
    pub visibility: Visibility,
    #[serde(default)]
    pub status: Status,
    pub blocks: Vec<Block>,
    /// Fields this version does not know about, kept so they survive a round trip.
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "schema.ts"))]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Block {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub version: u32,
    /// Left untyped so unknown and newer blocks are never lost.
    pub data: Value,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "schema.ts"))]
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Visibility {
    #[default]
    Private,
    Public,
    /// A value this version does not know, kept as written. Never treated as public.
    #[serde(untagged)]
    Other(Value),
}

impl Visibility {
    /// The only check that may decide whether a page is published.
    pub fn is_public(&self) -> bool {
        matches!(self, Self::Public)
    }
}

#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "schema.ts"))]
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    #[default]
    Draft,
    Ready,
    Reviewed,
    Published,
    /// A value this version does not know, kept as written.
    #[serde(untagged)]
    Other(Value),
}
