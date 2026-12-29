use std::collections::{BTreeMap, BTreeSet, HashMap};

use hypomnema_schema::{
    COLORS, LAYOUTS, Layout, Module, PROJECT_SCHEMA_VERSION, Page, ProjectConfig, Severity, Site,
    THEMES, is_safe_path, is_valid_id, parse_page, validate_page,
};
use serde::Serialize;

use crate::{CONFIG_FILE, Files, MODULE_FILE, PAGE_SUFFIX};

#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum ProjectError {
    #[error("there is no {CONFIG_FILE}")]
    MissingConfig,
    #[error("{CONFIG_FILE} cannot be read: {0}")]
    InvalidConfig(String),
    #[error("this project was made with a newer version of Hypomnema (format {0})")]
    NewerVersion(u32),
    #[error("the folder {0:?} in {CONFIG_FILE} is not allowed")]
    UnsafeFolder(String),
    #[error("the folders {0:?} and {1:?} in {CONFIG_FILE} overlap")]
    OverlappingFolders(String, String),
}

#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "document.ts"))]
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Project {
    pub id: String,
    pub title: String,
    #[cfg_attr(
        test,
        ts(type = "{ content: string, simulations: string, assets: string }")
    )]
    pub layout: Layout,
    pub site: SiteStyle,
    pub children: Vec<Item>,
    pub issues: Vec<ProjectIssue>,
}

/// The config's [`Site`] with every field, also those that its file leaves out.
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "document.ts"))]
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SiteStyle {
    pub theme: String,
    pub color: String,
    pub description: String,
    pub layout: String,
    pub numbered: bool,
    pub authors: String,
    pub logo: String,
}

impl From<Site> for SiteStyle {
    fn from(site: Site) -> Self {
        Self {
            theme: site.theme,
            color: site.color,
            description: site.description,
            layout: site.layout,
            numbered: site.numbered,
            authors: site.authors,
            logo: site.logo,
        }
    }
}

#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "document.ts"))]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ItemKind {
    Page,
    Module,
}

/// A page or module in reading order.
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "document.ts"))]
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Item {
    pub kind: ItemKind,
    /// `None` if the file is broken or a folder has no `_module.json`.
    pub id: Option<String>,
    pub title: String,
    /// The page's file or the module's folder. Unique, unlike a damaged `id`.
    pub path: String,
    pub public: bool,
    /// Only chapters have these two.
    pub description: Option<String>,
    pub color: Option<String>,
    pub children: Vec<Item>,
}

#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "document.ts"))]
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ProjectIssue {
    pub path: String,
    #[cfg_attr(test, ts(type = "\"error\" | \"warning\""))]
    pub severity: Severity,
    pub message: String,
}

pub(crate) fn read_config(files: &Files) -> Result<ProjectConfig, ProjectError> {
    let source = files.get(CONFIG_FILE).ok_or(ProjectError::MissingConfig)?;
    let config: ProjectConfig = serde_json::from_str(source)
        .map_err(|error| ProjectError::InvalidConfig(error.to_string()))?;
    if config.schema_version > PROJECT_SCHEMA_VERSION {
        return Err(ProjectError::NewerVersion(config.schema_version));
    }
    check_layout(&config.layout)?;
    Ok(config)
}

pub(crate) fn check_layout(layout: &Layout) -> Result<(), ProjectError> {
    let folders = [&layout.content, &layout.simulations, &layout.assets];
    for folder in folders {
        let first = folder.split('/').next().unwrap_or_default();
        if !is_safe_path(folder) || first.eq_ignore_ascii_case(".github") {
            return Err(ProjectError::UnsafeFolder(folder.clone()));
        }
    }
    for (i, a) in folders.iter().enumerate() {
        for b in &folders[i + 1..] {
            if contains(a, b) || contains(b, a) {
                return Err(ProjectError::OverlappingFolders(
                    a.to_string(),
                    b.to_string(),
                ));
            }
        }
    }
    Ok(())
}

/// Whether `inner` is `folder` or something in it, on systems that ignore case too.
fn contains(folder: &str, inner: &str) -> bool {
    let (folder, inner) = (folder.to_lowercase(), inner.to_lowercase());
    let rest = inner.strip_prefix(&folder);
    rest.is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
}

pub fn load(files: &Files) -> Result<Project, ProjectError> {
    let config = read_config(files)?;
    let mut loader = Loader::new(files, &config.layout.content);
    if !is_valid_id(&config.id) {
        loader.error(CONFIG_FILE, "the project ID is not valid");
    }
    if config.title.trim().is_empty() {
        loader.error(CONFIG_FILE, "the project title is empty");
    }
    let site = config.site.unwrap_or_default();
    for (kind, name, known) in [
        ("theme", &site.theme, &THEMES[..]),
        ("website layout", &site.layout, &LAYOUTS),
    ] {
        if !known.contains(&name.as_str()) {
            let message = format!("the {kind} {name:?} is not known");
            loader.report(CONFIG_FILE, Severity::Warning, message);
        }
    }
    loader.check_color(CONFIG_FILE, &site.color);
    let children = loader.folder(&config.layout.content, &config.children, CONFIG_FILE);
    Ok(Project {
        id: config.id,
        title: config.title,
        layout: config.layout,
        site: site.into(),
        children,
        issues: loader.issues,
    })
}

struct Loader<'a> {
    files: &'a Files,
    /// Pages and subfolders directly inside each folder.
    entries: BTreeMap<&'a str, BTreeSet<&'a str>>,
    /// Where each ID was first used.
    ids: HashMap<String, String>,
    issues: Vec<ProjectIssue>,
}

impl<'a> Loader<'a> {
    fn new(files: &'a Files, content: &str) -> Self {
        let mut entries = BTreeMap::<_, BTreeSet<_>>::new();
        let mut issues = Vec::new();
        let prefix = format!("{content}/");
        for path in files.keys().filter(|path| path.starts_with(&prefix)) {
            let is_module = path.ends_with(&format!("/{MODULE_FILE}"));
            if !is_module && !path.ends_with(PAGE_SUFFIX) {
                continue;
            }
            if !is_safe_path(path) {
                issues.push(ProjectIssue {
                    path: path.clone(),
                    severity: Severity::Error,
                    message: "this file name does not work on every system".into(),
                });
            }
            let mut child = path.as_str();
            while let Some((parent, _)) = child.rsplit_once('/') {
                if parent.len() < content.len() {
                    break;
                }
                if !child.ends_with(&format!("/{MODULE_FILE}")) {
                    entries.entry(parent).or_default().insert(child);
                }
                child = parent;
            }
        }
        Self {
            files,
            entries,
            ids: HashMap::new(),
            issues,
        }
    }

    fn report(&mut self, path: &str, severity: Severity, message: impl Into<String>) {
        self.issues.push(ProjectIssue {
            path: path.to_owned(),
            severity,
            message: message.into(),
        });
    }

    fn error(&mut self, path: &str, message: impl Into<String>) {
        self.report(path, Severity::Error, message);
    }

    /// Items of a folder: first those in `order`, then the rest by path.
    fn folder(&mut self, folder: &str, order: &[String], order_file: &str) -> Vec<Item> {
        let entries = self.entries.get(folder).cloned().unwrap_or_default();
        let mut slugs = HashMap::<String, &str>::new();
        let mut items = Vec::new();
        for path in entries {
            let (item, slug) = if path.ends_with(PAGE_SUFFIX) {
                self.page(path)
            } else {
                (self.module(path), last_name(path).to_owned())
            };
            // Both would get the same address on the published site.
            if let Some(other) = slugs.insert(slug.to_lowercase(), path) {
                self.error(path, format!("{other:?} has the same address, {slug:?}"));
            }
            items.push(item);
        }
        let position = |item: &Item| {
            let listed = |id: &String| order.iter().position(|other| other == id);
            item.id.as_ref().and_then(listed).unwrap_or(usize::MAX)
        };
        items.sort_by_key(position);
        let missing = |id: &&String| items.iter().all(|item| item.id.as_ref() != Some(id));
        let missing = order.iter().filter(missing).count();
        if missing > 0 {
            let message = format!("the order lists {missing} missing pages or chapters");
            self.report(order_file, Severity::Warning, message);
        }
        items
    }

    fn page(&mut self, path: &str) -> (Item, String) {
        let stem = last_name(path).trim_end_matches(PAGE_SUFFIX);
        let mut item = Item {
            kind: ItemKind::Page,
            id: None,
            title: stem.to_owned(),
            path: path.to_owned(),
            public: false,
            description: None,
            color: None,
            children: Vec::new(),
        };
        match parse_page(&self.files[path]) {
            Ok(page) => {
                for issue in validate_page(&page) {
                    let place = issue.block_index.map(|i| format!("block {}: ", i + 1));
                    let message = place.unwrap_or_default() + &issue.message;
                    self.report(path, issue.severity, message);
                }
                let Page {
                    id,
                    title,
                    slug,
                    visibility,
                    ..
                } = page;
                self.claim(&id, path);
                item.id = Some(id);
                item.title = title;
                item.public = visibility.is_public();
                (item, slug)
            }
            Err(error) => {
                self.error(path, error.to_string());
                let slug = item.title.clone();
                (item, slug)
            }
        }
    }

    fn module(&mut self, folder: &str) -> Item {
        let path = format!("{folder}/{MODULE_FILE}");
        let mut item = Item {
            kind: ItemKind::Module,
            id: None,
            title: last_name(folder).to_owned(),
            path: folder.to_owned(),
            public: false,
            description: None,
            color: None,
            children: Vec::new(),
        };
        let mut order = Vec::new();
        match self
            .files
            .get(&path)
            .map(|s| serde_json::from_str::<Module>(s))
        {
            None => self.report(&path, Severity::Warning, "this chapter has no title yet"),
            Some(Err(error)) => self.error(&path, format!("cannot be read: {error}")),
            Some(Ok(module)) => {
                if module.schema_version > PROJECT_SCHEMA_VERSION {
                    self.error(&path, "this chapter was made with a newer version");
                }
                self.claim(&module.id, &path);
                item.id = Some(module.id);
                item.title = module.title;
                if let Some(color) = &module.color {
                    self.check_color(&path, color);
                }
                item.description = module.description;
                item.color = module.color;
                order = module.children;
            }
        }
        item.children = self.folder(folder, &order, &path);
        item
    }

    fn check_color(&mut self, path: &str, color: &str) {
        if !COLORS.contains(&color) {
            let message = format!("the color {color:?} is not known");
            self.report(path, Severity::Warning, message);
        }
    }

    fn claim(&mut self, id: &str, path: &str) {
        if let Some(first) = self.ids.insert(id.to_owned(), path.to_owned()) {
            self.error(path, format!("{first:?} has the same ID, {id:?}"));
        }
    }
}

pub(crate) fn last_name(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}
