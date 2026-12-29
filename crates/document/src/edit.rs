use std::collections::HashSet;

use hypomnema_schema::{
    COLORS, LAYOUTS, Layout, Module, PAGE_SCHEMA_VERSION, PROJECT_SCHEMA_VERSION, Page,
    ProjectConfig, SchemaError, Status, THEMES, Visibility, is_valid_id, parse_page,
    to_canonical_json,
};
use serde::{Deserialize, Serialize};
use serde_json::Map;

use crate::{
    CONFIG_FILE, Files, Item, ItemKind, MODULE_FILE, PAGE_SUFFIX, Project, ProjectError, load,
    project::{check_layout, last_name, read_config},
};

/// A change to the structure of a project. `parent` is a module's folder, or `null` for the
/// top level. New IDs come from the caller, because this crate has no randomness.
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "document.ts"))]
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Edit {
    /// Adds a page from its source. Its slug changes if a sibling already uses it.
    AddPage {
        source: String,
        parent: Option<String>,
    },
    /// Adds an empty page.
    NewPage {
        id: String,
        title: String,
        parent: Option<String>,
    },
    NewModule {
        id: String,
        title: String,
        parent: Option<String>,
    },
    RenameProject {
        title: String,
    },
    /// Uses other folders and moves everything in the old ones.
    SetFolders {
        content: String,
        simulations: String,
        assets: String,
    },
    /// `id` is used only if the folder had no `_module.json`.
    RenameModule {
        path: String,
        title: String,
        id: String,
    },
    /// How the website looks.
    SetSite {
        theme: String,
        color: String,
        description: String,
        layout: String,
        numbered: bool,
        authors: String,
        /// A file in the assets folder, or empty.
        logo: String,
    },
    /// How a chapter appears on the website. `color` is `null` to use the one around it.
    DescribeModule {
        path: String,
        description: String,
        color: Option<String>,
    },
    /// Puts pages on the website or takes them off it. The only edit that does so.
    SetPublic {
        paths: Vec<String>,
        public: bool,
    },
    /// Puts an item at `index` among the other items of `parent`.
    Move {
        path: String,
        parent: Option<String>,
        index: usize,
    },
    /// Removes a page, or a module with everything in its folder.
    Remove {
        path: String,
    },
}

/// A file to write, or to delete if `source` is `None`.
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "document.ts"))]
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Change {
    pub path: String,
    pub source: Option<String>,
}

#[derive(Debug, thiserror::Error)]
pub enum EditError {
    #[error(transparent)]
    Project(#[from] ProjectError),
    #[error(transparent)]
    Schema(#[from] SchemaError),
    #[error("{0:?} is not in this project")]
    NotFound(String),
    #[error("the title is empty")]
    EmptyTitle,
    #[error("the ID {0:?} is not valid or is already used")]
    BadId(String),
    #[error("a chapter cannot be moved into itself")]
    IntoItself,
    #[error("give the chapter {0:?} a title first")]
    UntitledModule(String),
    #[error("{0:?} is not a known theme, color or layout")]
    UnknownStyle(String),
    #[error("there is already a file at {0:?}")]
    Occupied(String),
    #[error("{0:?} has a problem that must be fixed first")]
    Damaged(String),
}

type Result<T> = std::result::Result<T, EditError>;

/// The files of an empty project.
pub fn new_project(id: &str, title: &str, layout: Layout) -> Result<Vec<Change>> {
    check_layout(&layout)?;
    if !is_valid_id(id) {
        return Err(EditError::BadId(id.to_owned()));
    }
    let config = ProjectConfig {
        schema_version: PROJECT_SCHEMA_VERSION,
        id: id.to_owned(),
        title: checked_title(title)?,
        layout,
        children: Vec::new(),
        site: None,
        extra: Map::new(),
    };
    Ok(vec![Change {
        path: CONFIG_FILE.into(),
        source: Some(to_canonical_json(&config)?),
    }])
}

/// Works out which files an edit changes. Nothing else in the project is touched.
pub fn apply(files: &Files, edit: Edit) -> Result<Vec<Change>> {
    let mut editor = Editor {
        project: load(files)?,
        after: files.clone(),
    };
    editor.run(edit)?;
    let after = &editor.after;
    let removed = files.keys().filter(|path| !after.contains_key(*path));
    let removed = removed.map(|path| Change {
        path: path.clone(),
        source: None,
    });
    let written = after
        .iter()
        .filter(|(path, text)| files.get(*path) != Some(text));
    let written = written.map(|(path, text)| Change {
        path: path.clone(),
        source: Some(text.clone()),
    });
    Ok(removed.chain(written).collect())
}

struct Editor {
    /// The tree before the edit.
    project: Project,
    after: Files,
}

impl Editor {
    fn run(&mut self, edit: Edit) -> Result<()> {
        match edit {
            Edit::NewPage { id, title, parent } => {
                let title = checked_title(&title)?;
                let page = Page {
                    schema_version: PAGE_SCHEMA_VERSION,
                    slug: slugify(&title, "page"),
                    id,
                    title,
                    visibility: Visibility::Private,
                    status: Status::Draft,
                    blocks: Vec::new(),
                    extra: Map::new(),
                };
                self.add_page(page, parent.as_deref())
            }
            Edit::AddPage { source, parent } => {
                self.add_page(parse_page(&source)?, parent.as_deref())
            }
            Edit::NewModule { id, title, parent } => {
                self.check_new_id(&id)?;
                let title = checked_title(&title)?;
                let folder = self.folder(parent.as_deref())?;
                let name = self.free_name(&folder, &slugify(&title, "chapter"));
                let module = Module {
                    schema_version: PROJECT_SCHEMA_VERSION,
                    id: id.clone(),
                    title,
                    children: Vec::new(),
                    description: None,
                    color: None,
                    extra: Map::new(),
                };
                self.write(format!("{folder}/{name}/{MODULE_FILE}"), &module)?;
                self.insert(parent.as_deref(), Some(id), usize::MAX)
            }
            Edit::RenameProject { title } => {
                let mut config = read_config(&self.after)?;
                config.title = checked_title(&title)?;
                self.write(CONFIG_FILE.into(), &config)
            }
            Edit::SetFolders {
                content,
                simulations,
                assets,
            } => {
                let mut config = read_config(&self.after)?;
                let old = config.layout.clone();
                config.layout = Layout {
                    content,
                    simulations,
                    assets,
                    extra: old.extra.clone(),
                };
                check_layout(&config.layout)?;
                self.move_folders(&old, &config.layout)?;
                self.write(CONFIG_FILE.into(), &config)
            }
            Edit::RenameModule { path, title, id } => {
                let title = checked_title(&title)?;
                self.find_module(&path)?;
                let file = format!("{path}/{MODULE_FILE}");
                let module = if self.after.contains_key(&file) {
                    let module = self.read_module(&path)?;
                    Module { title, ..module }
                } else {
                    self.check_new_id(&id)?;
                    Module {
                        schema_version: PROJECT_SCHEMA_VERSION,
                        id,
                        title,
                        children: Vec::new(),
                        description: None,
                        color: None,
                        extra: Map::new(),
                    }
                };
                self.write(file, &module)
            }
            Edit::SetSite {
                theme,
                color,
                description,
                layout,
                numbered,
                authors,
                logo,
            } => {
                check_style(&LAYOUTS, &layout)?;
                check_style(&THEMES, &theme)?;
                check_style(&COLORS, &color)?;
                let mut config = read_config(&self.after)?;
                let site = config.site.get_or_insert_default();
                site.theme = theme;
                site.color = color;
                site.description = description.trim().to_owned();
                site.layout = layout;
                site.numbered = numbered;
                site.authors = authors.trim().to_owned();
                site.logo = logo;
                self.write(CONFIG_FILE.into(), &config)
            }
            Edit::DescribeModule {
                path,
                description,
                color,
            } => {
                if let Some(color) = &color {
                    check_style(&COLORS, color)?;
                }
                self.find_module(&path)?;
                let mut module = self.read_module(&path)?;
                let description = description.trim();
                module.description = (!description.is_empty()).then(|| description.to_owned());
                module.color = color;
                self.write(format!("{path}/{MODULE_FILE}"), &module)
            }
            Edit::SetPublic { paths, public } => {
                for path in paths {
                    if self.find(&path)?.kind != ItemKind::Page {
                        return Err(EditError::NotFound(path));
                    }
                    let mut page = parse_page(&self.after[&path])
                        .map_err(|_| EditError::Damaged(path.clone()))?;
                    if page.visibility.is_public() == public {
                        continue;
                    }
                    page.visibility = match public {
                        true => Visibility::Public,
                        false => Visibility::Private,
                    };
                    self.write(path, &page)?;
                }
                Ok(())
            }
            Edit::Move {
                path,
                parent,
                index,
            } => self.relocate(&path, parent.as_deref(), index),
            Edit::Remove { path } => {
                let item = self.find(&path)?.clone();
                self.take_out(&item)?;
                let inside = format!("{path}/");
                let keep = |file: &String| *file != path && !file.starts_with(&inside);
                self.after.retain(|file, _| keep(file));
                Ok(())
            }
        }
    }

    fn move_folders(&mut self, old: &Layout, new: &Layout) -> Result<()> {
        let folders = [
            (&old.content, &new.content),
            (&old.simulations, &new.simulations),
            (&old.assets, &new.assets),
        ];
        let target = |path: &str| {
            folders.iter().find_map(|(from, to)| {
                let rest = path.strip_prefix(from.as_str())?.strip_prefix('/')?;
                Some(format!("{to}/{rest}"))
            })
        };
        // All out first, so that folders can also swap places.
        let (moving, staying): (Files, Files) = std::mem::take(&mut self.after)
            .into_iter()
            .partition(|(path, _)| target(path).is_some());
        self.after = staying;
        for (path, text) in moving {
            let path = target(&path).expect("checked above");
            if self.after.insert(path.clone(), text).is_some() {
                return Err(EditError::Occupied(path));
            }
        }
        Ok(())
    }

    fn add_page(&mut self, mut page: Page, parent: Option<&str>) -> Result<()> {
        self.check_new_id(&page.id)?;
        let folder = self.folder(parent)?;
        page.slug = self.free_name(&folder, &slugify(&page.slug, "page"));
        let id = page.id.clone();
        self.write(format!("{folder}/{}{PAGE_SUFFIX}", page.slug), &page)?;
        self.insert(parent, Some(id), usize::MAX)
    }

    fn relocate(&mut self, path: &str, parent: Option<&str>, index: usize) -> Result<()> {
        let item = self.find(path)?.clone();
        let target = self.folder(parent)?;
        if target == path || target.starts_with(&format!("{path}/")) {
            return Err(EditError::IntoItself);
        }
        let (current, _) = path.rsplit_once('/').unwrap_or_default();
        if target != current {
            self.take_out(&item)?;
            match item.kind {
                ItemKind::Module => {
                    let name = self.free_name(&target, last_name(path));
                    let inside = format!("{path}/");
                    // Everything in the folder moves, including files we do not know.
                    let moving = self.after.keys().filter(|file| file.starts_with(&inside));
                    for file in moving.cloned().collect::<Vec<_>>() {
                        let text = self.after.remove(&file).expect("listed");
                        let rest = &file[inside.len()..];
                        self.after.insert(format!("{target}/{name}/{rest}"), text);
                    }
                }
                ItemKind::Page => {
                    let text = self.after.remove(path).expect("listed");
                    let stem = last_name(path).trim_end_matches(PAGE_SUFFIX);
                    match parse_page(&text) {
                        Ok(mut page) => {
                            page.slug = self.free_name(&target, &slugify(&page.slug, "page"));
                            self.write(format!("{target}/{}{PAGE_SUFFIX}", page.slug), &page)?;
                        }
                        // A damaged page can still be moved, exactly as it is.
                        Err(_) => {
                            let name = self.free_name(&target, stem);
                            self.after
                                .insert(format!("{target}/{name}{PAGE_SUFFIX}"), text);
                        }
                    }
                }
            }
        }
        self.insert(parent, item.id, index)
    }

    /// Sets the order of `parent` so that `id` is at `index` among its other items.
    fn insert(&mut self, parent: Option<&str>, id: Option<String>, index: usize) -> Result<()> {
        // Damaged items have no ID to list; they stay at the end.
        let Some(id) = id else { return Ok(()) };
        let siblings = match parent {
            None => &self.project.children,
            Some(path) => &self.find_module(path)?.children,
        };
        let ids = siblings.iter().filter_map(|item| item.id.clone());
        let mut order: Vec<String> = ids.filter(|other| *other != id).collect();
        order.insert(index.min(order.len()), id);
        // Keep entries for items that are not here, such as a co-author's page still to come.
        let listed = match parent {
            None => read_config(&self.after)?.children,
            Some(path) => self.read_module(path)?.children,
        };
        for other in listed {
            if !order.contains(&other) {
                order.push(other);
            }
        }
        self.set_order(parent, order)
    }

    /// Removes an item from its parent's order.
    fn take_out(&mut self, item: &Item) -> Result<()> {
        let (folder, _) = item.path.rsplit_once('/').unwrap_or_default();
        let parent = (folder != self.project.layout.content).then(|| folder.to_owned());
        let listed = match &parent {
            None => read_config(&self.after)?.children,
            Some(path) if !self.after.contains_key(&format!("{path}/{MODULE_FILE}")) => {
                return Ok(());
            }
            Some(path) => self.read_module(path)?.children,
        };
        let keep = |id: &String| item.id.as_ref() != Some(id);
        let order: Vec<String> = listed.iter().filter(|id| keep(id)).cloned().collect();
        if order.len() == listed.len() {
            return Ok(());
        }
        self.set_order(parent.as_deref(), order)
    }

    fn set_order(&mut self, parent: Option<&str>, order: Vec<String>) -> Result<()> {
        match parent {
            None => {
                let mut config = read_config(&self.after)?;
                config.children = order;
                self.write(CONFIG_FILE.into(), &config)
            }
            Some(path) => {
                let mut module = self.read_module(path)?;
                module.children = order;
                self.write(format!("{path}/{MODULE_FILE}"), &module)
            }
        }
    }

    fn read_module(&self, folder: &str) -> Result<Module> {
        let file = format!("{folder}/{MODULE_FILE}");
        let source = self.after.get(&file);
        let source = source.ok_or_else(|| EditError::UntitledModule(last_name(folder).into()))?;
        let module: Module =
            serde_json::from_str(source).map_err(|_| EditError::Damaged(file.clone()))?;
        if module.schema_version > PROJECT_SCHEMA_VERSION {
            return Err(EditError::Damaged(file));
        }
        Ok(module)
    }

    fn write<T: Serialize>(&mut self, path: String, value: &T) -> Result<()> {
        self.after.insert(path, to_canonical_json(value)?);
        Ok(())
    }

    fn folder(&self, parent: Option<&str>) -> Result<String> {
        match parent {
            None => Ok(self.project.layout.content.clone()),
            Some(path) => Ok(self.find_module(path)?.path.clone()),
        }
    }

    fn find_module(&self, path: &str) -> Result<&Item> {
        let item = self.find(path)?;
        match item.kind {
            ItemKind::Module => Ok(item),
            ItemKind::Page => Err(EditError::NotFound(path.to_owned())),
        }
    }

    fn find(&self, path: &str) -> Result<&Item> {
        fn search<'a>(items: &'a [Item], path: &str) -> Option<&'a Item> {
            items.iter().find_map(|item| {
                if item.path == path {
                    Some(item)
                } else {
                    search(&item.children, path)
                }
            })
        }
        search(&self.project.children, path).ok_or_else(|| EditError::NotFound(path.to_owned()))
    }

    fn check_new_id(&self, id: &str) -> Result<()> {
        fn used(items: &[Item], id: &str) -> bool {
            let is = |item: &Item| item.id.as_deref() == Some(id) || used(&item.children, id);
            items.iter().any(is)
        }
        if is_valid_id(id) && !used(&self.project.children, id) {
            Ok(())
        } else {
            Err(EditError::BadId(id.to_owned()))
        }
    }

    fn free_name(&self, folder: &str, name: &str) -> String {
        free_name(&taken_names(&self.after, folder), name)
    }
}

/// Names of pages and chapters in `folder`, in lower case.
pub fn taken_names(files: &Files, folder: &str) -> HashSet<String> {
    let prefix = format!("{folder}/");
    let mut taken = HashSet::new();
    for (path, text) in files {
        let Some(rest) = path.strip_prefix(&prefix) else {
            continue;
        };
        let first = rest.split('/').next().unwrap_or_default();
        taken.insert(first.trim_end_matches(PAGE_SUFFIX).to_lowercase());
        // A page's address can differ from its file name.
        if rest.ends_with(PAGE_SUFFIX)
            && !rest.contains('/')
            && let Ok(page) = parse_page(text)
        {
            taken.insert(page.slug.to_lowercase());
        }
    }
    taken
}

/// `name`, or `name-2` and so on if it is taken. Ignores case, because some file systems do.
pub fn free_name(taken: &HashSet<String>, name: &str) -> String {
    let free = |name: &String| !taken.contains(&name.to_lowercase());
    let numbered = (2..).map(|n| format!("{name}-{n}"));
    let mut names = std::iter::once(name.to_owned()).chain(numbered);
    names.find(free).expect("endless")
}

fn check_style(known: &[&str], name: &str) -> Result<()> {
    if known.contains(&name) {
        Ok(())
    } else {
        Err(EditError::UnknownStyle(name.to_owned()))
    }
}

fn checked_title(title: &str) -> Result<String> {
    let title = title.trim();
    if title.is_empty() {
        return Err(EditError::EmptyTitle);
    }
    Ok(title.to_owned())
}

/// Turns a title into a name for files and web addresses. Keeps letters of any language.
pub fn slugify(title: &str, fallback: &str) -> String {
    let lower = title.to_lowercase();
    let allowed = |c: char| c.is_alphanumeric() && !c.is_uppercase();
    let words = lower.split(|c| !allowed(c)).filter(|word| !word.is_empty());
    let mut slug = String::new();
    for word in words {
        if slug.chars().count() + word.chars().count() > 60 {
            break;
        }
        if !slug.is_empty() {
            slug.push('-');
        }
        slug.push_str(word);
    }
    if slug.is_empty() {
        return fallback.to_owned();
    }
    // Names such as "con" cannot be files on Windows.
    if hypomnema_schema::is_safe_path(&slug) {
        slug
    } else {
        format!("{slug}-{fallback}")
    }
}
