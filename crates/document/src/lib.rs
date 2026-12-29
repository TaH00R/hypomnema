//! Works on a whole project, given as file paths and their text. Reading and writing the
//! files is up to the caller, so the same code serves browser storage, folders and GitHub.

mod edit;
mod layout;
mod project;
mod site;

use std::collections::BTreeMap;

pub use edit::{Change, Edit, EditError, apply, free_name, new_project, slugify, taken_names};
pub use layout::{Folder, FolderKind, Repository, Suggestion, suggest_layout};
pub use project::{Item, ItemKind, Project, ProjectError, ProjectIssue, SiteStyle, load};
pub use site::{SiteEntry, SitePlan, plan_site};

/// Text files by path. Paths use `/` and are relative to the project.
pub type Files = BTreeMap<String, String>;

pub const CONFIG_FILE: &str = "hypomnema.config.json";
pub const MODULE_FILE: &str = "_module.json";
pub const PAGE_SUFFIX: &str = ".page.json";
