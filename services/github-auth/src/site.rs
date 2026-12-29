//! Publishes a website: its files go to a branch of their own, which GitHub Pages serves.
//! No other branch is ever written here.

use reqwest::Method;
use serde::Serialize;
use serde_json::{Value, json};

use crate::{
    config::Config,
    error::Error,
    github::{Entry, GitHub, send},
    input::Website,
};

const BRANCH: &str = "gh-pages";
/// Shows that a branch holds a website from here, so that replacing all of it is safe.
const MARKER: &str = "site-files/hypomnema.txt";
/// Turns off GitHub's own page builder.
const NO_JEKYLL: &str = ".nojekyll";
/// GitHub puts the site's own domain here. Losing it would take the domain down.
const DOMAIN: &str = "CNAME";
pub const OUR_SITE_FILES: [&str; 3] = [MARKER, NO_JEKYLL, DOMAIN];

#[derive(Serialize)]
pub struct Site {
    /// The last published commit.
    head: Option<String>,
    private: bool,
    files: Vec<Entry>,
    pages: Pages,
}

#[derive(Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Pages {
    On {
        url: String,
    },
    Off,
    /// This app may not see or change the setting; the person has to look on GitHub.
    Unknown,
}

impl GitHub {
    /// What is published now. Fails if the repository has a website from somewhere else.
    pub async fn site(
        &self,
        config: &Config,
        token: &str,
        owner: &str,
        name: &str,
    ) -> Result<Site, Error> {
        let head = self.find_head(config, token, owner, name, BRANCH);
        let (head, private) = head.await?;
        let mut files = Vec::new();
        if let Some(head) = &head {
            let tree = self.tree(config, token, owner, name, head).await?;
            files = tree.files;
            if tree.truncated || !files.iter().any(|file| file.path == MARKER) {
                return Err(Error::forbidden(format!(
                    "this repository already has a branch {BRANCH} that HYPOMNEMA did not make. \
                     It was left alone. Use another repository for this website"
                )));
            }
        }
        let request = self.api(config, token, Method::GET, owner, name, "pages");
        let pages = match send(request).await {
            Ok(pages) => read_pages(&pages)?,
            Err(error) if error.is("notFound") => Pages::Off,
            Err(error) if error.is("refused") => Pages::Unknown,
            Err(error) => return Err(error),
        };
        Ok(Site {
            head,
            private,
            files,
            pages,
        })
    }

    /// Replaces the website with one new commit, and turns GitHub Pages on if it is off.
    pub async fn publish(
        &self,
        config: &Config,
        token: &str,
        owner: &str,
        name: &str,
        website: &Website,
    ) -> Result<Value, Error> {
        let now = self.site(config, token, owner, name).await?;
        if now.head != website.expected_head {
            return Err(Error::stale(now.head));
        }
        let post = |path: &str, body: Value| {
            let request = self.api(config, token, Method::POST, owner, name, path);
            send(request.json(&body))
        };
        let file = |path: &str, content: &str| json!({ "path": path, "mode": "100644", "type": "blob", "content": content });
        let mut tree = vec![
            file(
                MARKER,
                "HYPOMNEMA made this branch and replaces it with every publish.\n",
            ),
            file(NO_JEKYLL, ""),
        ];
        let stored = |path: &str, id: &str| json!({ "path": path, "mode": "100644", "type": "blob", "sha": id });
        for f in &website.files {
            if f.base64 {
                // A tree takes only text directly.
                let blob = json!({ "content": f.content, "encoding": "base64" });
                let blob = id(&post("git/blobs", blob).await?)?;
                tree.push(stored(&f.path, &blob));
            } else {
                tree.push(file(&f.path, &f.content));
            }
        }
        tree.extend(website.kept.iter().map(|f| stored(&f.path, &f.id)));
        if let Some(domain) = now.files.iter().find(|file| file.path == DOMAIN) {
            tree.push(stored(DOMAIN, &domain.id));
        }
        let tree = id(&post("git/trees", json!({ "tree": tree })).await?)?;
        let parents: Vec<_> = now.head.iter().collect();
        let commit = json!({ "message": "Publish website", "tree": tree, "parents": parents });
        let commit = id(&post("git/commits", commit).await?)?;

        // Nothing was visible until here. GitHub moves the branch only if it still is where
        // the new commit starts, so a website published in the meantime is not lost.
        let moved = if now.head.is_some() {
            let path = format!("git/refs/heads/{BRANCH}");
            let request = self.api(config, token, Method::PATCH, owner, name, &path);
            send(request.json(&json!({ "sha": commit, "force": false }))).await
        } else {
            let branch = format!("refs/heads/{BRANCH}");
            post("git/refs", json!({ "ref": branch, "sha": commit })).await
        };
        if let Err(error) = moved {
            let head = self.find_head(config, token, owner, name, BRANCH);
            let (head, _) = head.await?;
            if head.as_ref() != Some(&commit) {
                return Err(match head == now.head {
                    true => error,
                    false => Error::stale(head),
                });
            }
        }

        let mut pages = now.pages;
        if matches!(pages, Pages::Off) {
            let source = json!({ "branch": BRANCH, "path": "/" });
            let body = json!({ "build_type": "legacy", "source": source });
            // The website is stored already. If this fails, the person can do it on GitHub.
            pages = match post("pages", body).await {
                Ok(reply) => read_pages(&reply).unwrap_or(Pages::Unknown),
                Err(_) => Pages::Unknown,
            };
        }
        Ok(json!({ "head": commit, "pages": pages }))
    }

    fn api(
        &self,
        config: &Config,
        token: &str,
        method: Method,
        owner: &str,
        name: &str,
        path: &str,
    ) -> reqwest::RequestBuilder {
        let url = format!("{}/repos/{owner}/{name}/{path}", config.github_api_url);
        self.client.request(method, url).bearer_auth(token)
    }
}

fn read_pages(pages: &Value) -> Result<Pages, Error> {
    let source = &pages["source"];
    if pages["build_type"] == "workflow" || source["branch"] != BRANCH || source["path"] != "/" {
        return Err(Error::forbidden(
            "this repository already has another website. It was left alone. Use another \
             repository for this one",
        ));
    }
    Ok(match pages["html_url"].as_str() {
        Some(url) if url.starts_with("https://") || url.starts_with("http://") => Pages::On {
            url: url.to_owned(),
        },
        _ => Pages::Unknown,
    })
}

fn id(reply: &Value) -> Result<String, Error> {
    let id = reply["sha"].as_str().map(str::to_owned);
    id.ok_or_else(|| Error::github("GitHub sent an unexpected reply"))
}
