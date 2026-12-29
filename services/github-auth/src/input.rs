use std::collections::HashSet;

use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Deserialize;

use crate::{error::Error, site::OUR_SITE_FILES};

const MAX_FILES: usize = 500;
const MAX_SITE_FILES: usize = 2000;
const MAX_BLOBS: usize = 50;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Commit {
    pub branch: String,
    /// The commit the author's changes are based on.
    pub expected_head: String,
    pub message: String,
    /// Files to add or replace.
    #[serde(default)]
    pub files: Vec<File>,
    /// Paths of files to delete.
    #[serde(default)]
    pub deletions: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Blobs {
    pub blobs: Vec<String>,
}

impl Blobs {
    pub fn check(&self) -> Result<(), Error> {
        if self.blobs.is_empty() || self.blobs.len() > MAX_BLOBS {
            let message = format!("ask for 1 to {MAX_BLOBS} files at a time");
            return Err(Error::invalid(message));
        }
        self.blobs.iter().try_for_each(|id| check_oid(id))
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct File {
    pub path: String,
    pub content: String,
    /// `content` is Base64, for files that are not text.
    #[serde(default)]
    pub base64: bool,
}

impl File {
    /// For GitHub, which takes every file as Base64.
    pub fn to_base64(&self) -> String {
        match self.base64 {
            true => self.content.clone(),
            false => STANDARD.encode(&self.content),
        }
    }

    fn check(&self) -> Result<(), Error> {
        check_path(&self.path)?;
        if self.base64 && STANDARD.decode(&self.content).is_err() {
            return Err(Error::invalid(format!("{:?} is not Base64", self.path)));
        }
        Ok(())
    }
}

impl Commit {
    pub fn check(&self) -> Result<(), Error> {
        check_branch(&self.branch)?;
        check_oid(&self.expected_head)?;
        if self.message.trim().is_empty() || self.message.len() > 200 {
            return Err(Error::invalid("the message must have 1 to 200 characters"));
        }
        let count = self.files.len() + self.deletions.len();
        if count == 0 || count > MAX_FILES {
            let message = format!("a commit must change 1 to {MAX_FILES} files");
            return Err(Error::invalid(message));
        }
        self.files.iter().try_for_each(File::check)?;
        let mut seen = HashSet::new();
        let written = self.files.iter().map(|file| &file.path);
        for path in written.chain(&self.deletions) {
            check_path(path)?;
            if !seen.insert(path) {
                let message = format!("{path:?} is listed twice");
                return Err(Error::invalid(message));
            }
        }
        Ok(())
    }
}

/// One large file, sent before the website that names it in `kept`.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Blob {
    /// Base64.
    pub content: String,
}

impl Blob {
    pub fn check(&self) -> Result<(), Error> {
        match STANDARD.decode(&self.content) {
            Ok(_) => Ok(()),
            Err(_) => Err(Error::invalid("the file is not Base64")),
        }
    }
}

/// A whole website, which replaces the one before it.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Website {
    /// The commit of the website the author was shown, or `null` if there was none.
    pub expected_head: Option<String>,
    pub files: Vec<File>,
    /// Files that GitHub has already: from the website before it, or sent as a `Blob`.
    #[serde(default)]
    pub kept: Vec<Kept>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Kept {
    pub path: String,
    pub id: String,
}

impl Website {
    pub fn check(&self) -> Result<(), Error> {
        self.expected_head.as_deref().map_or(Ok(()), check_oid)?;
        if self.files.is_empty() || self.files.len() + self.kept.len() > MAX_SITE_FILES {
            let message = format!("a website must have 1 to {MAX_SITE_FILES} files");
            return Err(Error::invalid(message));
        }
        let mut seen = HashSet::from(OUR_SITE_FILES);
        self.files.iter().try_for_each(File::check)?;
        for Kept { path, id } in &self.kept {
            check_path(path)?;
            check_oid(id)?;
        }
        let kept = self.kept.iter().map(|file| &file.path);
        for path in self.files.iter().map(|file| &file.path).chain(kept) {
            if !seen.insert(path) {
                let message = format!("{path:?} is reserved or listed twice");
                return Err(Error::invalid(message));
            }
        }
        Ok(())
    }
}

/// The ID of a page, or of a document that is edited together.
pub fn check_id(id: &str) -> Result<(), Error> {
    let known = |c: char| c.is_ascii_alphanumeric() || "-_.".contains(c);
    if (1..=100).contains(&id.len()) && id.chars().all(known) {
        Ok(())
    } else {
        Err(Error::invalid("that is not an ID"))
    }
}

/// A full Git object ID.
pub fn check_oid(id: &str) -> Result<(), Error> {
    if id.len() == 40 && id.bytes().all(|b| b.is_ascii_hexdigit()) {
        Ok(())
    } else {
        Err(Error::invalid("that is not a full commit or file ID"))
    }
}

pub fn check_repository(owner: &str, name: &str) -> Result<(), Error> {
    let allowed = |text: &str, extra: &str| {
        (1..=100).contains(&text.len())
            && text
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || extra.contains(c))
    };
    if allowed(owner, "-_") && allowed(name, "-_.") && name != "." && name != ".." {
        Ok(())
    } else {
        Err(Error::invalid("that is not a repository name"))
    }
}

/// Git's rules for branch names, slightly stricter.
pub fn check_branch(branch: &str) -> Result<(), Error> {
    let bad_part = |part: &str| {
        part.is_empty() || part.starts_with('.') || part.ends_with('.') || part.ends_with(".lock")
    };
    let bad_char = |c: char| c.is_control() || c.is_whitespace() || "~^:?*[\\".contains(c);
    let bad = branch.len() > 200
        || branch.starts_with('-')
        || branch.contains("..")
        || branch.contains("@{")
        || branch.contains(bad_char)
        || branch.split('/').any(bad_part);
    if bad {
        return Err(Error::invalid("that is not a branch name"));
    }
    Ok(())
}

fn check_path(path: &str) -> Result<(), Error> {
    let bad_part =
        |part: &str| matches!(part, "" | "." | "..") || part.eq_ignore_ascii_case(".git");
    let bad = path.len() > 500
        || path.contains(|c: char| c.is_control() || c == '\\')
        || path.split('/').any(bad_part);
    if bad {
        let message = format!("{path:?} is not a path inside the repository");
        return Err(Error::invalid(message));
    }
    // Workflows run code with access to the repository. Adding one needs its own review step.
    let first = path.split('/').next().unwrap_or_default();
    if first.eq_ignore_ascii_case(".github") {
        return Err(Error::forbidden("files in .github cannot be changed here"));
    }
    Ok(())
}
