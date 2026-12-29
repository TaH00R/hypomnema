use std::collections::HashSet;

use serde::Deserialize;

use crate::error::Error;

const MAX_FILES: usize = 100;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Commit {
    pub branch: String,
    /// The commit the author's changes are based on.
    pub expected_head: String,
    pub message: String,
    pub files: Vec<File>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct File {
    pub path: String,
    pub content: String,
}

impl Commit {
    pub fn check(&self) -> Result<(), Error> {
        check_branch(&self.branch)?;
        let is_oid = self.expected_head.len() == 40
            && self.expected_head.bytes().all(|b| b.is_ascii_hexdigit());
        if !is_oid {
            return Err(Error::invalid("expectedHead must be a full commit ID"));
        }
        if self.message.trim().is_empty() || self.message.len() > 200 {
            return Err(Error::invalid("the message must have 1 to 200 characters"));
        }
        if self.files.is_empty() || self.files.len() > MAX_FILES {
            let message = format!("a commit must change 1 to {MAX_FILES} files");
            return Err(Error::invalid(message));
        }
        let mut seen = HashSet::new();
        for file in &self.files {
            check_path(&file.path)?;
            if !seen.insert(&file.path) {
                let message = format!("{:?} is listed twice", file.path);
                return Err(Error::invalid(message));
            }
        }
        Ok(())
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
