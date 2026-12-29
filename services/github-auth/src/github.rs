use std::time::Duration;

use reqwest::{Client, RequestBuilder, StatusCode, redirect};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{config::Config, error::Error, input::Commit};

const API_VERSION: &str = "2026-03-10";

/// Everything this service asks of GitHub. Hosts come only from the configuration.
pub struct GitHub {
    pub(crate) client: Client,
}

/// Has no `Debug`, so it cannot be printed by accident.
pub struct Token {
    pub access_token: String,
    pub lifetime: Duration,
}

#[derive(Serialize)]
pub struct Repository {
    owner: String,
    name: String,
    private: bool,
    default_branch: String,
}

#[derive(Serialize)]
pub struct Head {
    pub head: String,
    /// Checked every time, because a repository can be made public later.
    pub private: bool,
}

#[derive(Serialize)]
pub struct Tree {
    pub(crate) files: Vec<Entry>,
    /// The repository is so large that GitHub left files out.
    pub(crate) truncated: bool,
}

#[derive(Serialize)]
pub(crate) struct Entry {
    pub(crate) path: String,
    pub(crate) id: String,
    size: u64,
}

impl GitHub {
    pub fn new() -> Self {
        let client = Client::builder()
            .user_agent("hypomnema-github-auth")
            // Pictures take a while on a slow connection.
            .timeout(Duration::from_secs(60))
            // A redirect could carry credentials to another host.
            .redirect(redirect::Policy::none())
            .build()
            .expect("HTTP client");
        Self { client }
    }

    pub async fn exchange_code(
        &self,
        config: &Config,
        code: &str,
        verifier: &str,
    ) -> Result<Token, Error> {
        #[derive(Deserialize)]
        struct Reply {
            access_token: Option<String>,
            expires_in: Option<u64>,
        }
        let request = self
            .client
            .post(format!("{}/login/oauth/access_token", config.github_url))
            .header("Accept", "application/json")
            .form(&[
                ("client_id", config.client_id.as_str()),
                ("client_secret", &config.client_secret),
                ("code", code),
                ("redirect_uri", &config.callback_url()),
                ("code_verifier", verifier),
            ]);
        let reply: Reply = serde_json::from_value(send(request).await?)
            .map_err(|_| Error::github("GitHub sent an unexpected reply"))?;
        // GitHub reports a bad code with status 200 and no token.
        let access_token = reply
            .access_token
            .ok_or_else(|| Error::github("GitHub did not accept the sign-in. Try again"))?;
        let lifetime = Duration::from_secs(reply.expires_in.unwrap_or(8 * 60 * 60));
        Ok(Token {
            access_token,
            lifetime,
        })
    }

    pub async fn revoke(&self, config: &Config, token: &str) -> Result<(), Error> {
        let url = format!(
            "{}/applications/{}/token",
            config.github_api_url, config.client_id
        );
        let request = self
            .client
            .delete(url)
            .basic_auth(&config.client_id, Some(&config.client_secret))
            .json(&json!({ "access_token": token }));
        send(request).await.map(|_| ())
    }

    /// Repositories that both the person and the app installation can reach.
    pub async fn repositories(
        &self,
        config: &Config,
        token: &str,
    ) -> Result<Vec<Repository>, Error> {
        let base = &config.github_api_url;
        let get = |url: String| send(self.client.get(url).bearer_auth(token));
        let installations = get(format!("{base}/user/installations?per_page=100")).await?;
        let mut found = Vec::new();
        for installation in list(&installations["installations"]) {
            let Some(id) = installation["id"].as_u64() else {
                continue;
            };
            for page in 1.. {
                let url =
                    format!("{base}/user/installations/{id}/repositories?per_page=100&page={page}");
                let reply = get(url).await?;
                let repositories = list(&reply["repositories"]);
                found.extend(repositories.iter().filter_map(|repository| {
                    Some(Repository {
                        owner: repository["owner"]["login"].as_str()?.to_owned(),
                        name: repository["name"].as_str()?.to_owned(),
                        private: repository["private"].as_bool()?,
                        default_branch: repository["default_branch"].as_str()?.to_owned(),
                    })
                }));
                if repositories.len() < 100 {
                    break;
                }
            }
        }
        Ok(found)
    }

    /// The name of the person, if they may change the repository.
    pub async fn writer(
        &self,
        config: &Config,
        token: &str,
        owner: &str,
        name: &str,
    ) -> Result<String, Error> {
        let base = &config.github_api_url;
        let get = |url: String| send(self.client.get(url).bearer_auth(token));
        let repository = get(format!("{base}/repos/{owner}/{name}")).await?;
        if repository["permissions"]["push"] != true {
            let message = "only people who can change this repository can edit together";
            return Err(Error::forbidden(message));
        }
        let person = get(format!("{base}/user")).await?;
        let login = person["login"].as_str().map(str::to_owned);
        login.ok_or_else(|| Error::github("GitHub sent an unexpected reply"))
    }

    /// The commit a branch points to.
    pub async fn head(
        &self,
        config: &Config,
        token: &str,
        owner: &str,
        name: &str,
        branch: &str,
    ) -> Result<Head, Error> {
        let (head, private) = self.find_head(config, token, owner, name, branch).await?;
        Ok(Head {
            head: head.ok_or_else(Error::not_found)?,
            private,
        })
    }

    /// The commit a branch points to, if there is such a branch, and whether the
    /// repository is private.
    pub(crate) async fn find_head(
        &self,
        config: &Config,
        token: &str,
        owner: &str,
        name: &str,
        branch: &str,
    ) -> Result<(Option<String>, bool), Error> {
        const QUERY: &str = "query($owner: String!, $name: String!, $ref: String!) {
            repository(owner: $owner, name: $name) {
                isPrivate
                ref(qualifiedName: $ref) { target { oid } }
            }
        }";
        let variables = json!({
            "owner": owner, "name": name, "ref": format!("refs/heads/{branch}"),
        });
        let reply = self.graphql(config, token, QUERY, variables).await?;
        let repository = &reply["data"]["repository"];
        let private = repository["isPrivate"].as_bool();
        let head = repository["ref"]["target"]["oid"].as_str();
        // Without a repository there is no answer to whether it is private.
        Ok((
            head.map(str::to_owned),
            private.ok_or_else(Error::not_found)?,
        ))
    }

    /// All ordinary files at a commit. Leaves out symbolic links and submodules, which
    /// could point anywhere.
    pub async fn tree(
        &self,
        config: &Config,
        token: &str,
        owner: &str,
        name: &str,
        commit: &str,
    ) -> Result<Tree, Error> {
        let base = &config.github_api_url;
        let url = format!("{base}/repos/{owner}/{name}/git/trees/{commit}?recursive=1");
        let reply = send(self.client.get(url).bearer_auth(token)).await?;
        let files = list(&reply["tree"]).iter().filter_map(|entry| {
            let ordinary = matches!(entry["mode"].as_str()?, "100644" | "100755");
            ordinary.then_some(())?;
            Some(Entry {
                path: entry["path"].as_str()?.to_owned(),
                id: entry["sha"].as_str()?.to_owned(),
                size: entry["size"].as_u64()?,
            })
        });
        Ok(Tree {
            files: files.collect(),
            // Missing means that we cannot be sure we have everything.
            truncated: reply["truncated"].as_bool().unwrap_or(true),
        })
    }

    /// Texts of files by ID, in the same order; `None` for anything that is not text.
    pub async fn texts(
        &self,
        config: &Config,
        token: &str,
        owner: &str,
        name: &str,
        ids: &[String],
    ) -> Result<Vec<Option<String>>, Error> {
        let mut variables = json!({ "owner": owner, "name": name });
        let mut parameters = String::from("$owner: String!, $name: String!");
        let mut fields = String::new();
        for (i, id) in ids.iter().enumerate() {
            variables[format!("f{i}")] = json!(id);
            parameters += &format!(", $f{i}: GitObjectID!");
            fields += &format!("f{i}: object(oid: $f{i}) {{ ...text }} ");
        }
        let query = format!(
            "query({parameters}) {{ repository(owner: $owner, name: $name) {{ {fields} }} }}
            fragment text on Blob {{ text isBinary isTruncated }}"
        );
        let reply = self.graphql(config, token, &query, variables).await?;
        let repository = &reply["data"]["repository"];
        if !repository.is_object() {
            return Err(Error::not_found());
        }
        // Otherwise a failed read would look like a file that is not text.
        if !list(&reply["errors"]).is_empty() {
            return Err(Error::github("GitHub could not read some of the files"));
        }
        let text = |i: usize| {
            let blob = &repository[format!("f{i}")];
            let whole = blob["isTruncated"] == false && blob["isBinary"] != true;
            whole.then(|| blob["text"].as_str().map(str::to_owned))?
        };
        Ok((0..ids.len()).map(text).collect())
    }

    /// Any file by ID, as Base64.
    pub async fn blob(
        &self,
        config: &Config,
        token: &str,
        owner: &str,
        name: &str,
        id: &str,
    ) -> Result<String, Error> {
        let base = &config.github_api_url;
        let url = format!("{base}/repos/{owner}/{name}/git/blobs/{id}");
        let reply = send(self.client.get(url).bearer_auth(token)).await?;
        let content = reply["content"].as_str();
        let content = content.filter(|_| reply["encoding"] == "base64");
        let content = content.ok_or_else(|| Error::github("GitHub sent an unexpected reply"))?;
        // GitHub breaks it into lines.
        Ok(content.split_whitespace().collect())
    }

    /// Stores one Base64 file and returns its ID. Nobody sees it until something names it.
    pub async fn add_blob(
        &self,
        config: &Config,
        token: &str,
        owner: &str,
        name: &str,
        content: &str,
    ) -> Result<String, Error> {
        let base = &config.github_api_url;
        let url = format!("{base}/repos/{owner}/{name}/git/blobs");
        let blob = json!({ "content": content, "encoding": "base64" });
        let reply = send(self.client.post(url).bearer_auth(token).json(&blob)).await?;
        let id = reply["sha"].as_str().map(str::to_owned);
        id.ok_or_else(|| Error::github("GitHub sent an unexpected reply"))
    }

    /// Adds one commit, only if the branch still points to `commit.expected_head`. GitHub
    /// checks and moves the branch in a single step, so no one else's work can be lost.
    pub async fn commit(
        &self,
        config: &Config,
        token: &str,
        owner: &str,
        name: &str,
        commit: &Commit,
    ) -> Result<String, Error> {
        const MUTATION: &str = "mutation($input: CreateCommitOnBranchInput!) {
            createCommitOnBranch(input: $input) { commit { oid } }
        }";
        let additions: Vec<Value> = commit
            .files
            .iter()
            .map(|file| json!({ "path": file.path, "contents": file.to_base64() }))
            .collect();
        let delete = |path: &String| json!({ "path": path });
        let deletions: Vec<Value> = commit.deletions.iter().map(delete).collect();
        let variables = json!({ "input": {
            "branch": {
                "repositoryNameWithOwner": format!("{owner}/{name}"),
                "branchName": commit.branch,
            },
            "expectedHeadOid": commit.expected_head,
            "message": { "headline": commit.message },
            "fileChanges": { "additions": additions, "deletions": deletions },
        }});
        let reply = self.graphql(config, token, MUTATION, variables).await?;
        let created = &reply["data"]["createCommitOnBranch"]["commit"]["oid"];
        if let Some(oid) = created.as_str() {
            return Ok(oid.to_owned());
        }
        // GitHub does not document its error for a moved branch, so look at the branch itself.
        let head = self.head(config, token, owner, name, &commit.branch);
        let head = head.await?.head;
        if head != commit.expected_head {
            return Err(Error::stale(head));
        }
        let reason = reply["errors"][0]["message"].as_str().unwrap_or("unknown");
        Err(Error::github(format!(
            "GitHub refused the commit: {reason}"
        )))
    }

    async fn graphql(
        &self,
        config: &Config,
        token: &str,
        query: &str,
        variables: Value,
    ) -> Result<Value, Error> {
        let request = self
            .client
            .post(format!("{}/graphql", config.github_api_url))
            .bearer_auth(token)
            .json(&json!({ "query": query, "variables": variables }));
        send(request).await
    }
}

fn list(value: &Value) -> &[Value] {
    value.as_array().map_or(&[], Vec::as_slice)
}

/// Error texts here are our own: a library's message could include a URL or header.
pub(crate) async fn send(request: RequestBuilder) -> Result<Value, Error> {
    let request = request.header("X-GitHub-Api-Version", API_VERSION);
    let response = request
        .send()
        .await
        .map_err(|_| Error::github("GitHub could not be reached, or did not answer in time"))?;
    match response.status() {
        StatusCode::NO_CONTENT => Ok(Value::Null),
        status if status.is_success() => response
            .json()
            .await
            .map_err(|_| Error::github("GitHub sent an unexpected reply")),
        StatusCode::UNAUTHORIZED => Err(Error::signed_out()),
        StatusCode::NOT_FOUND => Err(Error::not_found()),
        StatusCode::FORBIDDEN | StatusCode::TOO_MANY_REQUESTS => Err(Error::refused()),
        status => Err(Error::github(format!("GitHub answered {status}"))),
    }
}
