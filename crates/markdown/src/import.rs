use std::{
    cmp::Ordering,
    collections::{BTreeMap, BTreeSet, HashSet},
};

use hypomnema_document::{
    CONFIG_FILE, Change, Files, MODULE_FILE, PAGE_SUFFIX, ProjectError, free_name, load, slugify,
    taken_names,
};
use hypomnema_schema::{
    Module, PAGE_SCHEMA_VERSION, PROJECT_SCHEMA_VERSION, Page, ProjectConfig, SchemaError, Status,
    Visibility, to_canonical_json,
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::{Surroundings, convert};

#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "markdown.ts"))]
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Notes {
    /// Texts of the notes to turn into lessons, by path.
    #[cfg_attr(test, ts(type = "Record<string, string>"))]
    pub texts: BTreeMap<String, String>,
    /// All files beside them, for pictures and links.
    #[cfg_attr(test, ts(type = "string[]"))]
    pub paths: BTreeSet<String>,
    /// Where those files can be read on the web, ending in `/`.
    pub base_url: Option<String>,
    /// Starts all new IDs. From the caller, because this crate has no randomness.
    pub seed: String,
}

#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "markdown.ts"))]
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Import {
    /// Files to write in the project.
    #[cfg_attr(test, ts(type = "{ path: string, source: string | null }[]"))]
    pub changes: Vec<Change>,
    /// Picture files that the caller must copy.
    pub pictures: Vec<Picture>,
    pub problems: Vec<Problem>,
}

#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "markdown.ts"))]
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Picture {
    pub from: String,
    /// In the project.
    pub to: String,
}

/// Something in a note that a lesson cannot hold as it was.
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "markdown.ts"))]
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Problem {
    pub note: String,
    pub message: String,
}

#[derive(Debug)]
pub enum ImportError {
    Project(ProjectError),
    Schema(SchemaError),
}

impl std::fmt::Display for ImportError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Project(error) => error.fmt(f),
            Self::Schema(error) => error.fmt(f),
        }
    }
}

impl std::error::Error for ImportError {}

impl From<ProjectError> for ImportError {
    fn from(error: ProjectError) -> Self {
        Self::Project(error)
    }
}

impl From<SchemaError> for ImportError {
    fn from(error: SchemaError) -> Self {
        Self::Schema(error)
    }
}

/// Adds a private lesson for every note, after what the project already has. Folders become
/// chapters. Changes nothing by itself.
pub fn import_notes(files: &Files, notes: &Notes) -> Result<Import, ImportError> {
    let project = load(files)?;
    let ids = notes.texts.keys().enumerate();
    let lessons = ids.map(|(i, path)| (path.clone(), format!("p_{}_{}", notes.seed, i + 1)));
    let lessons = lessons.collect();
    let mut root = Folder::default();
    let shared = shared_folder(notes.texts.keys());
    for path in notes.texts.keys() {
        let mut folder = &mut root;
        let inner = &path[shared..];
        let (folders, name) = inner.rsplit_once('/').unwrap_or(("", inner));
        for part in folders.split('/').filter(|part| !part.is_empty()) {
            folder = folder.folders.entry(part).or_default();
        }
        folder.notes.push((name, path));
    }

    let mut importer = Importer {
        notes,
        around: Surroundings {
            lessons: &lessons,
            paths: &notes.paths,
            base_url: notes.base_url.as_deref(),
        },
        assets: &project.layout.assets,
        chapters: 0,
        import: Import {
            changes: Vec::new(),
            pictures: Vec::new(),
            problems: Vec::new(),
        },
        pictures: BTreeSet::new(),
    };
    let content = &project.layout.content;
    let added = importer.folder(&root, content, taken_names(files, content))?;

    // `load` has read it already.
    let config = serde_json::from_str(&files[CONFIG_FILE]);
    let mut config: ProjectConfig =
        config.map_err(|error| ProjectError::InvalidConfig(error.to_string()))?;
    let mut order: Vec<String> = Vec::new();
    let shown = project.children.iter().filter_map(|item| item.id.clone());
    for id in shown.chain(config.children).chain(added) {
        if !order.contains(&id) {
            order.push(id);
        }
    }
    config.children = order;
    importer.write(CONFIG_FILE.into(), &config)?;

    let Importer {
        mut import,
        pictures,
        assets,
        ..
    } = importer;
    let to_copy = pictures.into_iter().map(|from| Picture {
        to: format!("{assets}/{from}"),
        from,
    });
    // One that an earlier import copied is still there.
    import.pictures = to_copy
        .filter(|picture| !files.contains_key(&picture.to))
        .collect();
    Ok(import)
}

/// The length of the path of the folder that holds all notes, with its `/`.
fn shared_folder<'a>(mut paths: impl Iterator<Item = &'a String>) -> usize {
    let folder = |path: &str| path.rfind('/').map_or(0, |end| end + 1);
    let Some(first) = paths.next() else { return 0 };
    let mut shared = &first[..folder(first)];
    for path in paths {
        while !path.starts_with(shared) {
            shared = &shared[..folder(&shared[..shared.len() - 1])];
        }
    }
    shared.len()
}

#[derive(Default)]
struct Folder<'a> {
    folders: BTreeMap<&'a str, Folder<'a>>,
    /// File names and paths.
    notes: Vec<(&'a str, &'a String)>,
}

struct Importer<'a> {
    notes: &'a Notes,
    around: Surroundings<'a>,
    assets: &'a str,
    /// How many there are so far.
    chapters: usize,
    import: Import,
    /// Paths of picture files that are shown.
    pictures: BTreeSet<String>,
}

impl Importer<'_> {
    /// Returns the IDs of what it adds to the folder at `to`, in reading order.
    fn folder(
        &mut self,
        folder: &Folder,
        to: &str,
        mut taken: HashSet<String>,
    ) -> Result<Vec<String>, ImportError> {
        let notes = folder.notes.iter().map(|(name, path)| (*name, Ok(*path)));
        let folders = folder
            .folders
            .iter()
            .map(|(name, inner)| (*name, Err(inner)));
        let mut entries: Vec<_> = notes.chain(folders).collect();
        entries.sort_by(|(a, _), (b, _)| by_name(a, b));

        let mut ids = Vec::new();
        for (name, entry) in entries {
            let stem = match entry {
                Ok(_) => name.rsplit_once('.').map_or(name, |(stem, _)| stem),
                Err(_) => name,
            };
            let title = title_from(stem);
            let fallback = if entry.is_ok() { "page" } else { "chapter" };
            let name = free_name(&taken, &slugify(&title, fallback));
            taken.insert(name.to_lowercase());
            ids.push(match entry {
                Ok(path) => self.lesson(path, title, name, to)?,
                Err(inner) => self.chapter(inner, title, &format!("{to}/{name}"))?,
            });
        }
        Ok(ids)
    }

    fn chapter(&mut self, inner: &Folder, title: String, to: &str) -> Result<String, ImportError> {
        self.chapters += 1;
        let id = format!("m_{}_{}", self.notes.seed, self.chapters);
        let module = Module {
            schema_version: PROJECT_SCHEMA_VERSION,
            id: id.clone(),
            title,
            children: self.folder(inner, to, HashSet::new())?,
            description: None,
            color: None,
            extra: Map::new(),
        };
        self.write(format!("{to}/{MODULE_FILE}"), &module)?;
        Ok(id)
    }

    fn lesson(
        &mut self,
        path: &str,
        title: String,
        slug: String,
        to: &str,
    ) -> Result<String, ImportError> {
        let converted = convert(path, &self.notes.texts[path], &self.around);
        self.pictures.extend(converted.pictures);
        let problems = converted.problems.into_iter().map(|message| Problem {
            note: path.to_owned(),
            message,
        });
        self.import.problems.extend(problems);
        let id = self.around.lessons[path].clone();
        let file = format!("{to}/{slug}{PAGE_SUFFIX}");
        let page = Page {
            schema_version: PAGE_SCHEMA_VERSION,
            id: id.clone(),
            slug,
            title: converted.title.unwrap_or(title),
            // Even if the repository is public: publishing is always a separate step.
            visibility: Visibility::Private,
            status: Status::Draft,
            blocks: converted.blocks,
            // Where it came from, for a later comparison.
            extra: Map::from_iter([("importedFrom".to_owned(), Value::from(path))]),
        };
        self.write(file, &page)?;
        Ok(id)
    }

    fn write<T: Serialize>(&mut self, path: String, value: &T) -> Result<(), ImportError> {
        let source = Some(to_canonical_json(value)?);
        self.import.changes.push(Change { path, source });
        Ok(())
    }
}

/// `01-linear_algebra` becomes `Linear algebra`.
fn title_from(name: &str) -> String {
    let unnumbered = name.trim_start_matches(|c: char| c.is_ascii_digit());
    let is_numbered =
        unnumbered.len() < name.len() && unnumbered.starts_with(['-', '_', '.', ' ', ')']);
    let rest = unnumbered.trim_start_matches(['-', '_', '.', ' ', ')']);
    let name = if is_numbered && !rest.is_empty() {
        rest
    } else {
        name
    };
    let words: Vec<&str> = name
        .split(['-', '_', ' '])
        .filter(|w| !w.is_empty())
        .collect();
    let title = words.join(" ");
    let mut letters = title.chars();
    match letters.next() {
        Some(first) => first.to_uppercase().chain(letters).collect(),
        None => name.to_owned(),
    }
}

/// Introductions first, then as people count: 2 comes before 10.
fn by_name(a: &str, b: &str) -> Ordering {
    let (a, b) = (a.to_lowercase(), b.to_lowercase());
    let is_intro = |name: &str| name.starts_with("readme.") || name.starts_with("index.");
    let intro = is_intro(&b).cmp(&is_intro(&a));
    intro
        .then_with(|| number_parts(&a).cmp(&number_parts(&b)))
        .then_with(|| a.cmp(&b))
}

/// Text and numbers in turn. Numbers are compared by length first, so they can be of any size.
fn number_parts(name: &str) -> Vec<(String, usize, String)> {
    let mut parts = Vec::new();
    let mut rest = name;
    while !rest.is_empty() {
        let text = rest
            .find(|c: char| c.is_ascii_digit())
            .unwrap_or(rest.len());
        let (text, after) = rest.split_at(text);
        let digits = after
            .find(|c: char| !c.is_ascii_digit())
            .unwrap_or(after.len());
        let (digits, after) = after.split_at(digits);
        let number = digits.trim_start_matches('0');
        parts.push((text.to_owned(), number.len(), number.to_owned()));
        rest = after;
    }
    parts
}
