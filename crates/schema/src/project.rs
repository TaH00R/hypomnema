use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

/// `hypomnema.config.json`, always at the top of the repository or folder.
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "schema.ts"))]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectConfig {
    pub schema_version: u32,
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub layout: Layout,
    /// Order of the top-level pages and modules, by ID. Items missing here come last.
    #[serde(default)]
    pub children: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub site: Option<Site>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

/// How the published website looks.
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "schema.ts"))]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Site {
    /// One of [`THEMES`]. Text, so that a theme from a newer version is kept.
    pub theme: String,
    /// One of [`COLORS`].
    pub color: String,
    pub description: String,
    /// One of [`LAYOUTS`]. The later fields are left out of the file while they are unused.
    #[serde(skip_serializing_if = "is_first_layout")]
    pub layout: String,
    /// Numbers for chapters, pages and headings.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub numbered: bool,
    /// Who wrote it, as readers should see it.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub authors: String,
    /// A picture in the assets folder.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub logo: String,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

/// The first one is the default.
pub const THEMES: [&str; 5] = ["modern", "minimal", "textbook", "technical", "vivid"];

/// How the pages of the website are arranged. The first one is the default.
pub const LAYOUTS: [&str; 4] = ["cards", "list", "guide", "paper"];

fn is_first_layout(layout: &str) -> bool {
    layout == LAYOUTS[0]
}

/// Names instead of values, because each one has a readable light and dark version. The
/// first one is the default.
pub const COLORS: [&str; 8] = [
    "teal", "blue", "green", "purple", "red", "orange", "pink", "gray",
];

impl Default for Site {
    fn default() -> Self {
        Self {
            theme: THEMES[0].into(),
            color: COLORS[0].into(),
            description: String::new(),
            layout: LAYOUTS[0].into(),
            numbered: false,
            authors: String::new(),
            logo: String::new(),
            extra: Map::new(),
        }
    }
}

/// Folders the author chose, relative to the config file. Nothing outside them is changed.
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "schema.ts"))]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Layout {
    pub content: String,
    pub simulations: String,
    pub assets: String,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl Default for Layout {
    fn default() -> Self {
        Self {
            content: "content".into(),
            simulations: "simulations".into(),
            assets: "assets".into(),
            extra: Map::new(),
        }
    }
}

/// `_module.json`: describes the folder it is in.
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "schema.ts"))]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Module {
    pub schema_version: u32,
    pub id: String,
    pub title: String,
    /// Same meaning as [`ProjectConfig::children`].
    #[serde(default)]
    pub children: Vec<String>,
    /// Introduces the chapter on the website.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// One of [`COLORS`]; without it, that of the chapter around it or the site.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

/// Whether a path stays inside the project and works on every platform we support.
pub fn is_safe_path(path: &str) -> bool {
    path.len() <= 500 && path.split('/').all(is_safe_name)
}

fn is_safe_name(name: &str) -> bool {
    // Windows treats these as devices, with or without an extension.
    let stem = name.split('.').next().unwrap_or_default();
    let digits = |prefix: &str| {
        let rest = stem.to_ascii_lowercase();
        rest.strip_prefix(prefix)
            .is_some_and(|rest| rest.len() == 1 && rest.as_bytes()[0].is_ascii_digit())
    };
    let is_device = ["con", "prn", "aux", "nul"]
        .iter()
        .any(|device| stem.eq_ignore_ascii_case(device))
        || digits("com")
        || digits("lpt");
    !name.is_empty()
        && !is_device
        && !name.eq_ignore_ascii_case(".git")
        // Also rules out "." and "..".
        && !name.ends_with(['.', ' '])
        && !name.contains(|c: char| c.is_control() || "\\:*?\"<>|".contains(c))
}
