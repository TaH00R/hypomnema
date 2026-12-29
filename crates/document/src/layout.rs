use std::collections::{BTreeMap, BTreeSet};

use hypomnema_schema::Layout;
use serde::Serialize;

use crate::CONFIG_FILE;

/// What we propose for a repository or folder. Only a proposal: the author decides.
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "document.ts"))]
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Suggestion {
    pub repository: Repository,
    #[cfg_attr(
        test,
        ts(type = "{ content: string, simulations: string, assets: string }")
    )]
    pub layout: Layout,
    /// Existing top-level folders and what they seem to hold. They are left alone.
    pub folders: Vec<Folder>,
    /// Existing notes that could be turned into lessons. The originals would stay.
    pub notes: Vec<String>,
    /// The README files of folders, which may be notes too.
    pub readmes: Vec<String>,
}

#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "document.ts"))]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Repository {
    /// Nothing but files such as a README and a license.
    Empty,
    /// Already a Hypomnema project: use its own settings.
    Project,
    /// Holds other work.
    Existing,
}

#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "document.ts"))]
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Folder {
    pub path: String,
    pub kind: FolderKind,
}

#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "document.ts"))]
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum FolderKind {
    Code,
    Notebooks,
    Notes,
    Images,
    Data,
    Other,
}

/// Looks only at paths, with fixed rules, so the same repository always gives the same answer.
pub fn suggest_layout<S: AsRef<str>>(paths: &[S]) -> Suggestion {
    let paths: Vec<&str> = paths.iter().map(AsRef::as_ref).collect();
    // Hidden folders such as `.github` and installed packages say nothing about the author's work.
    let is_noise = |path: &&str| {
        path.split('/')
            .any(|part| part.starts_with('.') || ["node_modules", "target"].contains(&part))
    };
    let visible: Vec<&str> = paths.iter().copied().filter(|p| !is_noise(p)).collect();

    let mut counts = BTreeMap::<&str, BTreeMap<FolderKind, usize>>::new();
    for path in &visible {
        if let Some((folder, _)) = path.split_once('/') {
            let kinds = counts.entry(folder).or_default();
            *kinds.entry(kind_of(path)).or_default() += 1;
        }
    }
    let folders: Vec<Folder> = counts
        .iter()
        .map(|(path, kinds)| Folder {
            path: (*path).to_owned(),
            kind: main_kind(kinds),
        })
        .collect();

    let is_about = |path: &str| {
        let stem = path.split('.').next().unwrap_or_default();
        let known = ["readme", "license", "licence", "contributing", "changelog"];
        let known = known.contains(&stem.to_lowercase().as_str());
        known
            || stem.eq_ignore_ascii_case("code_of_conduct")
            || stem.eq_ignore_ascii_case("security")
    };
    let is_note = |path: &&str| {
        kind_of(path) == FolderKind::Notes && !is_about(path.rsplit('/').next().unwrap_or(path))
    };
    let notes: Vec<String> = visible
        .iter()
        .filter(|path| is_note(path))
        .map(|path| (*path).to_owned())
        .collect();

    let is_readme = |path: &&str| {
        let name = path.rsplit('/').next().unwrap_or(path);
        kind_of(path) == FolderKind::Notes && name.to_lowercase().starts_with("readme.")
    };
    let readmes = visible.iter().filter(|path| is_readme(path));
    let readmes = readmes.map(|path| (*path).to_owned()).collect();

    let repository = if paths.contains(&CONFIG_FILE) {
        Repository::Project
    } else if visible.iter().all(|path| is_about(path)) {
        Repository::Empty
    } else {
        Repository::Existing
    };
    let layout = match repository {
        Repository::Existing => beside_existing(&visible),
        _ => Layout::default(),
    };
    Suggestion {
        repository,
        layout,
        folders,
        notes,
        readmes,
    }
}

/// One new folder for everything of ours, so it never mixes with the author's files.
fn beside_existing(paths: &[&str]) -> Layout {
    let taken: BTreeSet<String> = paths
        .iter()
        .filter_map(|path| path.split('/').next())
        .map(str::to_lowercase)
        .collect();
    let names = ["course", "lessons", "hypomnema"].map(str::to_owned);
    let numbered = (2..).map(|n| format!("hypomnema-{n}"));
    let mut names = names.into_iter().chain(numbered);
    let base = names.find(|name| !taken.contains(name)).expect("endless");
    Layout {
        content: format!("{base}/content"),
        simulations: format!("{base}/simulations"),
        assets: format!("{base}/assets"),
        ..Layout::default()
    }
}

/// The most common kind; a few images or data files do not decide if there is anything else.
fn main_kind(kinds: &BTreeMap<FolderKind, usize>) -> FolderKind {
    let telling = |kind: &FolderKind| {
        matches!(
            kind,
            FolderKind::Code | FolderKind::Notebooks | FolderKind::Notes
        )
    };
    let any_telling = kinds.keys().any(telling);
    kinds
        .iter()
        .filter(|(kind, _)| !any_telling || telling(kind))
        // On a tie the earlier kind wins.
        .max_by_key(|(kind, count)| (**count, std::cmp::Reverse(**kind)))
        .map_or(FolderKind::Other, |(kind, _)| *kind)
}

fn kind_of(path: &str) -> FolderKind {
    let name = path.rsplit('/').next().unwrap_or(path);
    let extension = name.rsplit_once('.').map_or("", |(_, extension)| extension);
    match extension.to_ascii_lowercase().as_str() {
        "ipynb" => FolderKind::Notebooks,
        "md" | "markdown" => FolderKind::Notes,
        "png" | "jpg" | "jpeg" | "gif" | "svg" | "webp" | "mp4" | "webm" => FolderKind::Images,
        "csv" | "tsv" | "parquet" | "npy" | "npz" | "h5" | "pkl" | "pt" | "onnx" => {
            FolderKind::Data
        }
        "py" | "rs" | "js" | "jsx" | "ts" | "tsx" | "c" | "h" | "cpp" | "hpp" | "java" | "go"
        | "jl" | "r" | "m" | "rb" | "cs" | "kt" | "swift" | "sh" | "sql" => FolderKind::Code,
        _ => FolderKind::Other,
    }
}
