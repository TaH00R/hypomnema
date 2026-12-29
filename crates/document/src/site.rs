use std::collections::BTreeSet;

use hypomnema_schema::{COLORS, LAYOUTS, PAGE_SCHEMA_VERSION, THEMES, is_valid_slug, parse_page};
use serde::Serialize;

use crate::{Files, Item, ItemKind, Project, ProjectError, load, project::last_name};

/// Holds style sheets on the website, so no chapter or page may have this address.
const RESERVED: &str = "site-files";

/// Any other page keeps its own address and title, so that none disappears into the start page.
const HOME: [&str; 2] = ["home", "index"];

/// What a website contains and where. Private pages, and chapters without public pages, are
/// left out completely, so whatever is built from this cannot reveal them.
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "document.ts"))]
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SitePlan {
    pub title: String,
    pub description: String,
    pub theme: String,
    pub color: String,
    pub layout: String,
    pub numbered: bool,
    pub authors: String,
    /// A file in `assets`, if there is a logo.
    pub logo: Option<String>,
    /// The public top-level page with one of [`HOME`] as its slug. Its text opens the start page.
    pub home: Option<SiteEntry>,
    /// Everything else, in reading order.
    pub entries: Vec<SiteEntry>,
    /// The folder that image blocks name files in.
    pub assets: String,
    /// Reasons why the website cannot be built yet.
    pub problems: Vec<String>,
}

#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "document.ts"))]
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SiteEntry {
    pub kind: ItemKind,
    pub title: String,
    /// The page's or chapter's ID, which links name.
    pub id: Option<String>,
    /// The page's file or the chapter's folder.
    pub path: String,
    /// Folder on the website, such as `mathematics/vectors`. Empty for the start page.
    pub url: String,
    pub description: Option<String>,
    /// Its own color, or that of the chapter around it, or the site's.
    pub color: String,
    pub children: Vec<SiteEntry>,
}

pub fn plan_site(files: &Files) -> Result<SitePlan, ProjectError> {
    let project = load(files)?;
    let known = |name: &str, all: &[&str]| match all.contains(&name) {
        true => name.to_owned(),
        false => all[0].to_owned(),
    };
    let color = known(&project.site.color, &COLORS);
    let mut planner = Planner {
        files,
        urls: BTreeSet::from([RESERVED.to_owned()]),
        problems: Vec::new(),
    };
    let is_home = |item: &&Item| {
        item.kind == ItemKind::Page
            && item.public
            && parse_page(&files[&item.path]).is_ok_and(|page| HOME.contains(&page.slug.as_str()))
    };
    let home = project.children.iter().find(is_home);
    let home = home.map(|item| {
        let mut entry = planner.page(item, "", &color);
        entry.url = String::new();
        entry
    });
    let rest = |item: &&Item| home.as_ref().is_none_or(|home| home.path != item.path);
    let entries = planner.entries(project.children.iter().filter(rest), "", &color);
    if home.is_none() && entries.is_empty() {
        let message = "no page is public yet".to_owned();
        planner.problems.push(message);
    }
    let Project {
        title,
        site,
        layout,
        ..
    } = project;
    Ok(SitePlan {
        title,
        description: site.description,
        theme: known(&site.theme, &THEMES),
        layout: known(&site.layout, &LAYOUTS),
        numbered: site.numbered,
        authors: site.authors,
        logo: Some(site.logo).filter(|logo| !logo.is_empty()),
        color,
        home,
        entries,
        assets: layout.assets,
        problems: planner.problems,
    })
}

struct Planner<'a> {
    files: &'a Files,
    /// In lower case, because some hosts ignore case.
    urls: BTreeSet<String>,
    problems: Vec<String>,
}

impl Planner<'_> {
    fn entries<'b>(
        &mut self,
        items: impl Iterator<Item = &'b Item>,
        parent: &str,
        color: &str,
    ) -> Vec<SiteEntry> {
        let mut entries = Vec::new();
        for item in items {
            match item.kind {
                ItemKind::Page if item.public => {
                    let entry = self.page(item, parent, color);
                    self.claim(&entry);
                    entries.push(entry);
                }
                ItemKind::Page => {}
                ItemKind::Module => {
                    let own = item.color.as_deref().filter(|c| COLORS.contains(c));
                    let color = own.unwrap_or(color);
                    let url = join(parent, last_name(&item.path));
                    let children = self.entries(item.children.iter(), &url, color);
                    if children.is_empty() {
                        continue;
                    }
                    let entry = SiteEntry {
                        kind: ItemKind::Module,
                        id: item.id.clone(),
                        title: item.title.clone(),
                        path: item.path.clone(),
                        url,
                        description: item.description.clone(),
                        color: color.to_owned(),
                        children,
                    };
                    self.claim(&entry);
                    entries.push(entry);
                }
            }
        }
        entries
    }

    fn page(&mut self, item: &Item, parent: &str, color: &str) -> SiteEntry {
        // It is public, so it was read before.
        let page = parse_page(&self.files[&item.path]).expect("a public page can be read");
        if page.schema_version > PAGE_SCHEMA_VERSION {
            let message = format!("{:?} was made with a newer version", item.title);
            self.problems.push(message);
        }
        // Also keeps "/" and ".." out of addresses.
        if !is_valid_slug(&page.slug) {
            let message = format!("{:?} has an address that is not valid", item.title);
            self.problems.push(message);
        }
        SiteEntry {
            kind: ItemKind::Page,
            id: item.id.clone(),
            title: item.title.clone(),
            path: item.path.clone(),
            url: join(parent, &page.slug),
            description: None,
            color: color.to_owned(),
            children: Vec::new(),
        }
    }

    fn claim(&mut self, entry: &SiteEntry) {
        if !self.urls.insert(entry.url.to_lowercase()) {
            let message = format!("{:?} has an address that is already used", entry.title);
            self.problems.push(message);
        }
    }
}

fn join(parent: &str, name: &str) -> String {
    match parent {
        "" => name.to_owned(),
        parent => format!("{parent}/{name}"),
    }
}
