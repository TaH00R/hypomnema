//! Runs the real program against a fake GitHub that keeps one branch and checks what it is sent.

use std::{
    io::{BufRead, BufReader, Read, Write},
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex},
    time::Duration,
};

use axum::{
    Json, Router,
    body::Bytes,
    extract::{Path, State},
    http::{HeaderMap, Method, StatusCode},
    routing::{any, delete, get, post},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use futures_util::{SinkExt, StreamExt};
use reqwest::{Client, Response, Url, redirect};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio_tungstenite::{
    connect_async_with_config,
    tungstenite::{Message, client::IntoClientRequest, protocol::WebSocketConfig},
};

const SECRET: &str = "app-secret-value";
const TOKEN: &str = "ghu_token_value";
const STUDIO: &str = "http://localhost:5173";
const START: &str = "1111111111111111111111111111111111111111";
const NEXT: &str = "2222222222222222222222222222222222222222";

const PUBLISHED: &str = "3333333333333333333333333333333333333333";
const SITE: &str = "/api/repositories/ada/notes/site";

#[derive(Default)]
struct Fake {
    head: String,
    exchanges: Vec<String>,
    commits: Vec<Value>,
    revoked: Vec<String>,
    /// The branch `gh-pages` and the paths in it.
    site_head: Option<String>,
    site_files: Vec<String>,
    /// Requests that write Git objects, branches or settings: method, path and body.
    writes: Vec<(String, String, Value)>,
    /// The Pages setting, or the status GitHub answers instead.
    pages: Option<Value>,
    pages_refused: bool,
    /// Someone else publishes just before the branch is moved.
    site_race: bool,
    /// This person may only read the repository.
    read_only: bool,
}
type Shared = State<Arc<Mutex<Fake>>>;

async fn fake_github() -> (String, Arc<Mutex<Fake>>) {
    let fake = Arc::new(Mutex::new(Fake {
        head: START.into(),
        ..Fake::default()
    }));
    async fn exchange(State(fake): Shared, body: String) -> Json<Value> {
        let good = body.contains("code=good") && body.contains(SECRET);
        fake.lock().unwrap().exchanges.push(body);
        Json(if good {
            json!({"access_token": TOKEN, "expires_in": 28800, "token_type": "bearer"})
        } else {
            json!({"error": "bad_verification_code"})
        })
    }
    async fn graphql(
        State(fake): Shared,
        headers: HeaderMap,
        Json(body): Json<Value>,
    ) -> (StatusCode, Json<Value>) {
        if headers["authorization"] != format!("Bearer {TOKEN}") {
            return (StatusCode::UNAUTHORIZED, Json(json!({})));
        }
        if body["variables"]["input"]["message"]["headline"] == "slow" {
            tokio::time::sleep(Duration::from_millis(600)).await;
        }
        let mut fake = fake.lock().unwrap();
        let variables = &body["variables"];
        let input = &variables["input"];
        let reply = if !variables["f0"].is_null() {
            let text = json!({"text": "é\n", "isBinary": false, "isTruncated": false});
            let image = json!({"text": null, "isBinary": true, "isTruncated": false});
            let long = json!({"text": "cut o", "isBinary": false, "isTruncated": true});
            json!({"data": {"repository": {"f0": text, "f1": image, "f2": long, "f3": null}}})
        } else if input.is_null() {
            let known = variables["name"] == "notes" && variables["ref"] == "refs/heads/main";
            let site = fake.site_head.as_ref();
            let site = site.filter(|_| variables["ref"] == "refs/heads/gh-pages");
            let found = known.then_some(&fake.head).or(site);
            let found = found.map(|head| json!({"target": {"oid": head}}));
            json!({"data": {"repository": {"isPrivate": true, "ref": found}}})
        } else if input["expectedHeadOid"] == fake.head.as_str() {
            fake.commits.push(input.clone());
            fake.head = NEXT.into();
            json!({"data": {"createCommitOnBranch": {"commit": {"oid": NEXT}}}})
        } else {
            json!({"data": {"createCommitOnBranch": null}, "errors": [{"message": "moved"}]})
        };
        (StatusCode::OK, Json(reply))
    }
    async fn revoke(State(fake): Shared, body: Bytes) -> StatusCode {
        let body = String::from_utf8(body.to_vec()).unwrap();
        fake.lock().unwrap().revoked.push(body);
        StatusCode::NO_CONTENT
    }
    async fn repository(
        State(fake): Shared,
        method: Method,
        Path(path): Path<String>,
        body: Bytes,
    ) -> (StatusCode, Json<Value>) {
        let mut fake = fake.lock().unwrap();
        let body: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
        if method != Method::GET {
            let write = (method.to_string(), path.clone(), body.clone());
            fake.writes.push(write);
        }
        let ok = |body| (StatusCode::OK, Json(body));
        let fail = |status| (status, Json(json!({})));
        match (method.as_str(), path.as_str()) {
            (_, "pages") if fake.pages_refused => fail(StatusCode::FORBIDDEN),
            ("GET", "pages") => fake.pages.clone().map_or(fail(StatusCode::NOT_FOUND), ok),
            ("POST", "pages") => {
                let mut pages = body;
                pages["html_url"] = json!("https://ada.github.io/notes/");
                fake.pages = Some(pages.clone());
                ok(pages)
            }
            ("POST", "git/blobs") => ok(json!({"sha": "blob"})),
            ("GET", "git/blobs/2222222222222222222222222222222222222222") => {
                ok(json!({"encoding": "base64", "content": "iVBO\nRw==\n"}))
            }
            ("POST", "git/trees") => ok(json!({"sha": "tree"})),
            ("POST", "git/commits") => ok(json!({"sha": PUBLISHED})),
            ("POST", "git/refs") | ("PATCH", "git/refs/heads/gh-pages") => {
                if fake.site_race {
                    fake.site_head = Some(START.into());
                    return fail(StatusCode::UNPROCESSABLE_ENTITY);
                }
                fake.site_head = Some(PUBLISHED.into());
                ok(json!({}))
            }
            ("GET", tree) if tree.starts_with("git/trees/") => {
                let entry = |path| json!({"path": path, "mode": "100644", "sha": NEXT, "size": 3});
                let files: Vec<_> = fake.site_files.iter().map(entry).collect();
                ok(json!({"truncated": false, "tree": files}))
            }
            other => panic!("unexpected request {other:?}"),
        }
    }
    async fn details(State(fake): Shared, headers: HeaderMap) -> Json<Value> {
        assert_eq!(headers["authorization"], format!("Bearer {TOKEN}"));
        Json(json!({"permissions": {"push": !fake.lock().unwrap().read_only}}))
    }
    let person = json!({"login": "ada"});
    let installations = json!({"installations": [{"id": 7}]});
    let repositories = json!({"repositories": [{
        "name": "notes", "private": true, "default_branch": "main", "owner": {"login": "ada"}
    }]});
    let entry = |path: &str, mode: &str| json!({"path": path, "mode": mode, "type": "blob", "sha": NEXT, "size": 3});
    let tree = json!({"truncated": false, "tree": [
        entry("content/a.page.json", "100644"), entry("run.sh", "100755"), entry("link", "120000"),
        {"path": "content", "mode": "040000", "type": "tree", "sha": NEXT},
        {"path": "module", "mode": "160000", "type": "commit", "sha": NEXT},
    ]});
    let router = Router::new()
        .route("/login/oauth/access_token", post(exchange))
        .route("/graphql", post(graphql))
        .route("/user/installations", get(|| async { Json(installations) }))
        .route(
            "/user/installations/7/repositories",
            get(|| async { Json(repositories) }),
        )
        .route(
            &format!("/repos/ada/notes/git/trees/{START}"),
            get(|| async { Json(tree) }),
        )
        .route("/user", get(|| async { Json(person) }))
        .route("/repos/ada/notes", get(details))
        .route("/repos/ada/notes/{*path}", any(repository))
        .route("/applications/client-id/token", delete(revoke))
        .with_state(fake.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, router).await });
    (url, fake)
}

/// A running broker and a browser-like client that does not follow redirects.
struct Broker {
    process: Child,
    output: BufReader<std::process::ChildStdout>,
    url: String,
    github: Arc<Mutex<Fake>>,
    client: Client,
    cookies: Vec<(String, String)>,
    /// Everything the browser was sent.
    seen: String,
}

impl Broker {
    async fn start() -> Self {
        Self::start_at("http://localhost:8787").await
    }

    async fn start_at(public_url: &str) -> Self {
        let (github_url, github) = fake_github().await;
        let mut process = Command::new(env!("CARGO_BIN_EXE_hypomnema-github-auth"))
            // Away from any real .env file.
            .current_dir(std::env::temp_dir())
            .env("GITHUB_CLIENT_ID", "client-id")
            .env("GITHUB_CLIENT_SECRET", SECRET)
            .env("GITHUB_URL", &github_url)
            .env("GITHUB_API_URL", &github_url)
            .env("PUBLIC_URL", public_url)
            .env("STUDIO_URL", STUDIO)
            .env("PORT", "0")
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let mut output = BufReader::new(process.stdout.take().unwrap());
        let mut line = String::new();
        output.read_line(&mut line).unwrap();
        let address = line.trim().strip_prefix("listening on ").unwrap();
        Self {
            url: format!("http://{address}"),
            process,
            output,
            github,
            client: Client::builder()
                .redirect(redirect::Policy::none())
                .build()
                .unwrap(),
            cookies: Vec::new(),
            seen: String::new(),
        }
    }

    fn cookie_header(&self) -> String {
        let pairs = self.cookies.iter().map(|(k, v)| format!("{k}={v}"));
        pairs.collect::<Vec<_>>().join("; ")
    }

    fn note(&mut self, response: &Response) {
        self.seen += &format!("{:?}", response.headers());
        for cookie in response.headers().get_all("set-cookie") {
            let pair = cookie.to_str().unwrap().split(';').next().unwrap();
            let (name, value) = pair.split_once('=').unwrap();
            self.cookies.retain(|(known, _)| known != name);
            if !value.is_empty() {
                self.cookies.push((name.into(), value.into()));
            }
        }
    }

    async fn get(&mut self, path: &str) -> Response {
        let request = self.client.get(format!("{}{path}", self.url));
        let response = request.header("Cookie", self.cookie_header()).send().await;
        let response = response.unwrap();
        self.note(&response);
        response
    }

    async fn post(&mut self, path: &str, origin: Option<&str>, body: &Value) -> (u16, Value) {
        let mut request = self.client.post(format!("{}{path}", self.url));
        if let Some(origin) = origin {
            request = request.header("Origin", origin);
        }
        let request = request.header("Cookie", self.cookie_header()).json(body);
        let response = request.send().await.unwrap();
        self.note(&response);
        let status = response.status().as_u16();
        let text = response.text().await.unwrap();
        self.seen += &text;
        (status, serde_json::from_str(&text).unwrap_or(Value::Null))
    }

    async fn commit(&mut self, change: impl Fn(&mut Value)) -> (u16, Value) {
        let mut body = json!({
            "branch": "main", "expectedHead": START, "message": "Add a page",
            "files": [{"path": "content/a.page.json", "content": "{\"é\": 1}\n"}]
        });
        change(&mut body);
        self.post("/api/repositories/ada/notes/commits", Some(STUDIO), &body)
            .await
    }

    /// Starts a sign-in and returns GitHub's authorize address.
    async fn login(&mut self) -> Url {
        let response = self.get("/login").await;
        assert_eq!(response.status(), 303);
        location(&response)
    }

    async fn sign_in(&mut self) {
        let state = parameter(&self.login().await, "state");
        let response = self
            .get(&format!("/callback?code=good&state={state}"))
            .await;
        assert_eq!(location(&response).as_str(), format!("{STUDIO}/"));
    }

    /// Stops the program and returns everything it printed.
    fn stop(&mut self) -> String {
        self.process.kill().unwrap();
        let mut printed = String::new();
        self.output.read_to_string(&mut printed).unwrap();
        let mut errors = self.process.stderr.take().unwrap();
        errors.read_to_string(&mut printed).unwrap();
        self.process.wait().unwrap();
        printed
    }
}

impl Drop for Broker {
    fn drop(&mut self) {
        self.process.kill().ok();
        self.process.wait().ok();
    }
}

fn location(response: &Response) -> Url {
    Url::parse(response.headers()["location"].to_str().unwrap()).unwrap()
}

fn parameter(url: &Url, name: &str) -> String {
    let found = url.query_pairs().find(|(key, _)| key == name);
    found.unwrap().1.into_owned()
}

#[tokio::test]
async fn signing_in_and_committing_works_without_showing_secrets() {
    let mut broker = Broker::start().await;
    let authorize = broker.login().await;
    assert_eq!(authorize.path(), "/login/oauth/authorize");
    assert_eq!(parameter(&authorize, "code_challenge_method"), "S256");
    let state = parameter(&authorize, "state");
    let response = broker
        .get(&format!("/callback?code=good&state={state}"))
        .await;
    let cookies = format!("{:?}", response.headers().get_all("set-cookie"));
    assert!(cookies.contains("HttpOnly; SameSite=Strict"));

    // The verifier sent to GitHub belongs to the challenge the browser carried there.
    let sent = broker.github.lock().unwrap().exchanges[0].clone();
    let form = Url::parse(&format!("http://x/?{sent}")).unwrap();
    let digest = Sha256::digest(parameter(&form, "code_verifier"));
    let challenge = parameter(&authorize, "code_challenge");
    assert_eq!(URL_SAFE_NO_PAD.encode(digest), challenge);

    let listed: Value = broker.get("/api/repositories").await.json().await.unwrap();
    assert_eq!(listed[0]["owner"], "ada");
    let path = "/api/repositories/ada/notes/head?branch=main";
    let head: Value = broker.get(path).await.json().await.unwrap();
    assert_eq!(head, json!({"head": START, "private": true}));

    let (status, body) = broker.commit(|_| ()).await;
    assert_eq!((status, &body["head"]), (200, &json!(NEXT)));
    let commit = broker.github.lock().unwrap().commits[0].clone();
    assert_eq!(commit["branch"]["repositoryNameWithOwner"], "ada/notes");
    assert_eq!(
        commit["fileChanges"]["additions"][0],
        json!({"path": "content/a.page.json", "contents": "eyLDqSI6IDF9Cg=="})
    );

    let (status, _) = broker.post("/logout", Some(STUDIO), &Value::Null).await;
    assert_eq!(status, 204);
    assert!(broker.github.lock().unwrap().revoked[0].contains(TOKEN));
    assert_eq!(broker.get("/api/repositories").await.status(), 401);

    let verifier = parameter(&form, "code_verifier");
    let printed = broker.stop();
    assert!(printed.contains("POST /api/repositories/{owner}/{name}/commits 200"));
    for private in [SECRET, TOKEN, &verifier] {
        assert!(!broker.seen.contains(private), "sent to the browser");
        assert!(!printed.contains(private), "printed");
    }
    for private in [
        "code=good",
        &state,
        "content/a.page.json",
        "Add a page",
        "ada",
    ] {
        assert!(!printed.contains(private), "{private} was printed");
    }
}

#[tokio::test]
async fn files_are_listed_read_and_deleted() {
    let mut broker = Broker::start().await;
    let files = "/api/repositories/ada/notes/files";
    let wanted = json!({"blobs": [START, NEXT, START, NEXT]});
    assert_eq!(broker.post(files, Some(STUDIO), &wanted).await.0, 401);
    broker.sign_in().await;

    let tree = format!("/api/repositories/ada/notes/tree?commit={START}");
    let tree: Value = broker.get(&tree).await.json().await.unwrap();
    let paths: Vec<_> = tree["files"].as_array().unwrap().iter().collect();
    // Links and submodules are left out.
    assert_eq!(paths.len(), 2);
    assert_eq!(
        *paths[0],
        json!({"path": "content/a.page.json", "id": NEXT, "size": 3})
    );
    assert_eq!(tree["truncated"], false);

    let (status, body) = broker.post(files, Some(STUDIO), &wanted).await;
    assert_eq!(status, 200);
    assert_eq!(body["texts"], json!(["é\n", null, null, null]));
    for bad in [json!([]), json!(["main"]), json!(vec![START; 51])] {
        let (status, _) = broker
            .post(files, Some(STUDIO), &json!({ "blobs": bad }))
            .await;
        assert_eq!(status, 400);
    }
    let bad = "/api/repositories/ada/notes/tree?commit=main";
    assert_eq!(broker.get(bad).await.status(), 400);

    for path in ["../x", ".github/x", "content/a.page.json"] {
        // The last one is also being written.
        let (status, _) = broker.commit(|b| b["deletions"] = json!([path])).await;
        assert!([400, 403].contains(&status), "{path}");
    }
    let (status, _) = broker
        .commit(|b| {
            b["files"] = json!([]);
            b["deletions"] = json!(["old.json"]);
        })
        .await;
    assert_eq!(status, 200);
    let commit = broker.github.lock().unwrap().commits[0].clone();
    let expected = json!({"additions": [], "deletions": [{"path": "old.json"}]});
    assert_eq!(commit["fileChanges"], expected);
}

fn website(head: Option<&str>) -> Value {
    json!({"expectedHead": head, "files": [{"path": "index.html", "content": "<p>é"}]})
}

#[tokio::test]
async fn a_website_goes_to_its_own_branch_and_can_be_replaced() {
    let mut broker = Broker::start().await;
    assert_eq!(broker.post(SITE, Some(STUDIO), &website(None)).await.0, 401);
    broker.sign_in().await;
    let before: Value = broker.get(SITE).await.json().await.unwrap();
    let nothing = json!({"head": null, "private": true, "files": [], "pages": {"state": "off"}});
    assert_eq!(before, nothing);
    assert!(broker.github.lock().unwrap().writes.is_empty());

    let (status, reply) = broker.post(SITE, Some(STUDIO), &website(None)).await;
    assert_eq!(status, 200);
    let on = json!({"state": "on", "url": "https://ada.github.io/notes/"});
    assert_eq!(reply, json!({"head": PUBLISHED, "pages": on}));
    let writes = std::mem::take(&mut broker.github.lock().unwrap().writes);
    let paths: Vec<_> = writes.iter().map(|(_, path, _)| path.as_str()).collect();
    assert_eq!(paths, ["git/trees", "git/commits", "git/refs", "pages"]);
    assert!(writes[0].2.get("base_tree").is_none());
    assert_eq!(writes[1].2["parents"], json!([]));
    assert_eq!(writes[2].2["ref"], "refs/heads/gh-pages");

    // The second one starts at the first, keeps the domain, and does not touch the setting.
    let files = ["site-files/hypomnema.txt", "CNAME", "old/index.html"];
    broker.github.lock().unwrap().site_files = files.map(String::from).into();
    let (status, _) = broker
        .post(SITE, Some(STUDIO), &website(Some(PUBLISHED)))
        .await;
    assert_eq!(status, 200);
    let fake = broker.github.lock().unwrap();
    let [tree, commit, branch] = &fake.writes[..] else {
        panic!("{:?}", fake.writes);
    };
    let entries = tree.2["tree"].as_array().unwrap();
    let paths: Vec<_> = entries
        .iter()
        .map(|e| e["path"].as_str().unwrap())
        .collect();
    assert_eq!(
        paths,
        [
            "site-files/hypomnema.txt",
            ".nojekyll",
            "index.html",
            "CNAME"
        ]
    );
    assert_eq!(entries[3]["sha"], NEXT);
    assert_eq!(commit.2["parents"], json!([PUBLISHED]));
    assert_eq!(
        (branch.0.as_str(), &branch.2["force"]),
        ("PATCH", &json!(false))
    );
    assert!(fake.commits.is_empty());
    assert_eq!(fake.head, START);
}

#[tokio::test]
async fn pictures_are_read_and_stored_unchanged() {
    let mut broker = Broker::start().await;
    broker.sign_in().await;
    let blob = "/api/repositories/ada/notes/blob?id=";
    let reply = broker.get(&format!("{blob}{NEXT}")).await;
    let reply: Value = reply.json().await.unwrap();
    assert_eq!(reply["content"], "iVBORw==");
    assert_eq!(broker.get(&format!("{blob}../x")).await.status(), 400);

    let picture = json!({"path": "assets/a.png", "content": "iVBORw==", "base64": true});
    let (status, _) = broker.commit(|b| b["files"] = json!([picture])).await;
    assert_eq!(status, 200);
    let mut site = website(None);
    site["files"].as_array_mut().unwrap().push(picture.clone());
    assert_eq!(broker.post(SITE, Some(STUDIO), &site).await.0, 200);
    // One that is there already is not sent again.
    let mut again = website(Some(PUBLISHED));
    again["kept"] = json!([{"path": "assets/a.png", "id": NEXT}]);
    broker.github.lock().unwrap().site_files = vec!["site-files/hypomnema.txt".into()];
    assert_eq!(broker.post(SITE, Some(STUDIO), &again).await.0, 200);
    again["kept"][0]["id"] = json!("blob");
    assert_eq!(broker.post(SITE, Some(STUDIO), &again).await.0, 400);
    site["files"][1]["content"] = json!("not base64!");
    assert_eq!(broker.post(SITE, Some(STUDIO), &site).await.0, 400);
    // A large one can be sent ahead of the website.
    let writes = broker.github.lock().unwrap().writes.len();
    let path = "/api/repositories/ada/notes/blob";
    let large = json!({"content": "iVBORw=="});
    let (status, reply) = broker.post(path, Some(STUDIO), &large).await;
    assert_eq!((status, &reply["id"]), (200, &json!("blob")));
    assert_eq!(broker.post(path, None, &large).await.0, 403);
    let bad = json!({"content": "not base64!"});
    assert_eq!(broker.post(path, Some(STUDIO), &bad).await.0, 400);
    let mut fake = broker.github.lock().unwrap();
    assert_eq!(fake.writes.split_off(writes).len(), 1);
    let sent = &fake.commits[0]["fileChanges"]["additions"][0];
    assert_eq!(sent["contents"], "iVBORw==");
    assert_eq!(fake.writes[0].2["content"], "iVBORw==");
    let tree = fake.writes[1].2["tree"].as_array().unwrap();
    let stored = tree.iter().find(|entry| entry["path"] == "assets/a.png");
    assert_eq!(stored.unwrap()["sha"], "blob");
    let mut trees = fake.writes.iter().filter(|write| write.1 == "git/trees");
    let last = trees.next_back().unwrap().2["tree"].as_array().unwrap();
    let kept = last.iter().find(|entry| entry["path"] == "assets/a.png");
    assert_eq!(kept.unwrap()["sha"], NEXT);
    let blobs = fake.writes.iter().filter(|write| write.1 == "git/blobs");
    assert_eq!(blobs.count(), 1);
}

#[tokio::test]
async fn a_website_from_elsewhere_or_a_newer_one_is_not_replaced() {
    let mut broker = Broker::start().await;
    broker.sign_in().await;
    let github = broker.github.clone();

    // A branch that someone else made.
    github.lock().unwrap().site_head = Some(START.into());
    github.lock().unwrap().site_files = vec!["index.html".into()];
    assert_eq!(broker.get(SITE).await.status(), 403);
    assert_eq!(
        broker
            .post(SITE, Some(STUDIO), &website(Some(START)))
            .await
            .0,
        403
    );

    // Pages serves something else.
    github.lock().unwrap().site_head = None;
    for pages in [
        json!({"build_type": "legacy", "source": {"branch": "main", "path": "/docs"}}),
        json!({"build_type": "workflow", "source": {"branch": "gh-pages", "path": "/"}}),
    ] {
        github.lock().unwrap().pages = Some(pages);
        assert_eq!(broker.post(SITE, Some(STUDIO), &website(None)).await.0, 403);
    }
    github.lock().unwrap().pages = None;

    // Not what the author was shown.
    let (status, body) = broker.post(SITE, Some(STUDIO), &website(Some(NEXT))).await;
    assert_eq!((status, &body["code"]), (409, &json!("stale")));
    for path in [
        ".github/workflows/x.yml",
        "../x",
        "CNAME",
        ".nojekyll",
        "site-files/hypomnema.txt",
    ] {
        let mut bad = website(None);
        bad["files"][0]["path"] = json!(path);
        let (status, _) = broker.post(SITE, Some(STUDIO), &bad).await;
        assert!([400, 403].contains(&status), "{path}");
    }
    assert_eq!(
        broker
            .post(SITE, Some("https://evil.example"), &website(None))
            .await
            .0,
        403
    );
    assert!(github.lock().unwrap().writes.is_empty());

    github.lock().unwrap().site_race = true;
    let (status, body) = broker.post(SITE, Some(STUDIO), &website(None)).await;
    assert_eq!((status, &body["currentHead"]), (409, &json!(START)));
}

#[tokio::test]
async fn without_permission_for_the_setting_the_website_is_still_stored() {
    let mut broker = Broker::start().await;
    broker.sign_in().await;
    broker.github.lock().unwrap().pages_refused = true;
    let (status, reply) = broker.post(SITE, Some(STUDIO), &website(None)).await;
    assert_eq!(
        (status, &reply["pages"]),
        (200, &json!({"state": "unknown"}))
    );
    assert_eq!(
        broker.github.lock().unwrap().site_head.as_deref(),
        Some(PUBLISHED)
    );
}

#[tokio::test]
async fn a_stale_commit_is_refused_and_names_the_new_head() {
    let mut broker = Broker::start().await;
    broker.sign_in().await;
    broker.github.lock().unwrap().head = NEXT.into();
    let (status, body) = broker.commit(|_| ()).await;
    assert_eq!((status, &body["code"]), (409, &json!("stale")));
    assert_eq!(body["currentHead"], NEXT);
    assert!(broker.github.lock().unwrap().commits.is_empty());
}

#[tokio::test]
async fn sign_in_links_work_once_and_only_in_the_same_browser() {
    let mut broker = Broker::start().await;
    // Another browser: an attacker sends a victim their own link.
    let state = parameter(&broker.login().await, "state");
    let own = std::mem::take(&mut broker.cookies);
    let link = format!("/callback?code=good&state={state}");
    assert_eq!(broker.get(&link).await.status(), 400);
    broker.cookies = vec![("hypomnema_login".into(), "wrong".into())];
    assert_eq!(broker.get(&link).await.status(), 400);
    // The failed attempt used the link up, even for the right browser.
    broker.cookies = own;
    assert_eq!(broker.get(&link).await.status(), 400);
    assert_eq!(
        broker.get("/callback?code=good&state=x").await.status(),
        400
    );
    assert!(broker.github.lock().unwrap().exchanges.is_empty());

    // A code GitHub rejects, and pressing Cancel, both leave the person signed out.
    let state = parameter(&broker.login().await, "state");
    let bad = broker
        .get(&format!("/callback?code=bad&state={state}"))
        .await;
    assert_eq!(bad.status(), 502);
    let state = parameter(&broker.login().await, "state");
    let cancel = format!("/callback?error=access_denied&state={state}");
    assert_eq!(
        location(&broker.get(&cancel).await).as_str(),
        format!("{STUDIO}/")
    );
    assert_eq!(broker.get("/api/repositories").await.status(), 401);
}

#[tokio::test]
async fn other_sites_cannot_make_changes_or_read_replies() {
    let mut broker = Broker::start().await;
    broker.sign_in().await;
    let body = json!({
        "branch": "main", "expectedHead": START, "message": "m",
        "files": [{"path": "a", "content": ""}]
    });
    let path = "/api/repositories/ada/notes/commits";
    let evil = [
        "https://evil.example",
        "http://localhost:5173.evil.example",
        "null",
    ];
    for origin in evil.map(Some).into_iter().chain([None]) {
        let (status, _) = broker.post(path, origin, &body).await;
        assert_eq!(status, 403, "{origin:?}");
        assert_eq!(broker.post("/logout", origin, &Value::Null).await.0, 403);
    }
    assert!(broker.github.lock().unwrap().commits.is_empty());
    let request = broker
        .client
        .get(format!("{}/api/repositories", broker.url));
    let response = request.header("Origin", evil[0]).send().await.unwrap();
    let allowed = response.headers().get("access-control-allow-origin");
    assert!(allowed.is_none_or(|origin| origin == STUDIO));
}

#[tokio::test]
async fn unsafe_requests_never_reach_github() {
    let mut broker = Broker::start().await;
    assert_eq!(broker.commit(|_| ()).await.0, 401);
    broker.sign_in().await;
    for path in [
        "../x",
        "/etc/passwd",
        "a//b",
        "a/./b",
        "",
        "a\\b",
        ".git/config",
        "a/.GIT/x",
        "a\nb",
    ] {
        let (status, _) = broker.commit(|b| b["files"][0]["path"] = json!(path)).await;
        assert_eq!(status, 400, "{path:?}");
    }
    for path in [".github/workflows/x.yml", ".GitHub/x"] {
        let (status, _) = broker.commit(|b| b["files"][0]["path"] = json!(path)).await;
        assert_eq!(status, 403, "{path:?}");
    }
    for branch in [
        "", "-x", "a..b", "a b", "/a", "a/", "x.lock", "a@{1}", "a:b",
    ] {
        let (status, _) = broker.commit(|b| b["branch"] = json!(branch)).await;
        assert_eq!(status, 400, "{branch:?}");
    }
    let file = json!({"path": "a", "content": ""});
    for files in [json!([]), json!([file, file]), json!(vec![&file; 501])] {
        assert_eq!(broker.commit(|b| b["files"] = files.clone()).await.0, 400);
    }
    assert_eq!(
        broker.commit(|b| b["expectedHead"] = json!("main")).await.0,
        400
    );
    assert_eq!(broker.commit(|b| b["force"] = json!(true)).await.0, 422);
    let large = "x".repeat(31 * 1024 * 1024);
    let (status, _) = broker
        .commit(|b| b["files"][0]["content"] = json!(large))
        .await;
    assert_eq!(status, 413);
    let github = broker.github.clone();
    assert!(github.lock().unwrap().commits.is_empty());

    let bad = broker
        .get("/api/repositories/ada/a%2Fb/head?branch=main")
        .await;
    assert_eq!(bad.status(), 400);
    let unknown = broker
        .get("/api/repositories/ada/other/head?branch=main")
        .await;
    assert_eq!(unknown.status(), 404);
}

#[tokio::test]
async fn a_commit_is_finished_and_logged_even_if_the_page_closes() {
    let mut broker = Broker::start().await;
    broker.sign_in().await;
    let body = json!({
        "branch": "main", "expectedHead": START, "message": "slow",
        "files": [{"path": "a", "content": ""}]
    });
    let body = body.to_string();
    let request = format!(
        "POST /api/repositories/ada/notes/commits HTTP/1.1\r\nHost: x\r\nOrigin: {STUDIO}\r\n\
         Cookie: {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
        broker.cookie_header(),
        body.len(),
    );
    // A plain connection, to be sure that it really closes.
    let address = broker.url.strip_prefix("http://").unwrap();
    let mut page = std::net::TcpStream::connect(address).unwrap();
    page.write_all(request.as_bytes()).unwrap();
    tokio::time::sleep(Duration::from_millis(200)).await;
    drop(page);
    tokio::time::sleep(Duration::from_millis(1000)).await;
    assert_eq!(broker.github.lock().unwrap().commits.len(), 1);
    assert!(broker.stop().contains("/commits 200"));
}

#[tokio::test]
async fn cookies_are_locked_down_on_https() {
    let mut broker = Broker::start_at("https://auth.example.org").await;
    let response = broker.get("/login").await;
    let cookie = response.headers()["set-cookie"].to_str().unwrap();
    assert!(cookie.starts_with("__Host-hypomnema_login="));
    assert!(cookie.ends_with("; Secure"));
    let redirect = parameter(&location(&response), "redirect_uri");
    assert_eq!(redirect, "https://auth.example.org/callback");
}

#[test]
fn it_will_not_start_without_credentials() {
    let output = Command::new(env!("CARGO_BIN_EXE_hypomnema-github-auth"))
        .current_dir(std::env::temp_dir())
        .env_remove("GITHUB_CLIENT_ID")
        .output()
        .unwrap();
    assert!(!output.status.success());
    assert!(String::from_utf8_lossy(&output.stderr).contains("GITHUB_CLIENT_ID is not set"));
}

const LIVE: &str = "/api/repositories/ada/notes/live?branch=main&page=p_1&lineage=";

#[tokio::test]
async fn people_on_a_page_get_each_others_messages() {
    let mut broker = Broker::start().await;
    broker.sign_in().await;
    let join = async |lineage: &str, origin: &str| {
        let url = format!("{}{LIVE}{lineage}", broker.url.replace("http", "ws"));
        let mut request = url.into_client_request().unwrap();
        let headers = request.headers_mut();
        headers.insert("Origin", origin.parse().unwrap());
        headers.insert("Cookie", broker.cookie_header().parse().unwrap());
        let config = WebSocketConfig::default().max_frame_size(None);
        let connected = connect_async_with_config(request, Some(config), false).await;
        connected.map(|(socket, _)| socket)
    };
    let hello = |text: Message| serde_json::from_str::<Value>(text.to_text().unwrap()).unwrap();

    assert!(join("one", "https://evil.example").await.is_err());
    let mut first = join("one", STUDIO).await.unwrap();
    let mut second = join("two", STUDIO).await.unwrap();
    let greeting = hello(first.next().await.unwrap().unwrap());
    assert_eq!(
        greeting,
        json!({"login": "ada", "lineage": "one", "others": 0})
    );
    let greeting = hello(second.next().await.unwrap().unwrap());
    assert_eq!(
        greeting,
        json!({"login": "ada", "lineage": "one", "others": 1})
    );

    // Large enough for a video.
    let words = Message::binary(vec![7; 28 * 1024 * 1024]);
    first.send(words.clone()).await.unwrap();
    assert_eq!(second.next().await.unwrap().unwrap(), words);
    let answer = Message::binary(vec![1, 2, 3]);
    second.send(answer.clone()).await.unwrap();
    assert_eq!(first.next().await.unwrap().unwrap(), answer);

    // When everyone has left, the next person's document counts.
    drop((first, second));
    tokio::time::sleep(Duration::from_millis(200)).await;
    let mut third = join("three", STUDIO).await.unwrap();
    let greeting = hello(third.next().await.unwrap().unwrap());
    assert_eq!(greeting["lineage"], "three");

    broker.github.lock().unwrap().read_only = true;
    assert!(join("one", STUDIO).await.is_err());
}

#[tokio::test]
async fn it_says_why_someone_cannot_edit_together() {
    let mut broker = Broker::start().await;
    let live = format!("{LIVE}one");
    let ask = async |broker: &Broker, path: &str| {
        let request = broker.client.get(format!("{}{path}", broker.url));
        let request = request.header("Cookie", broker.cookie_header());
        let response = request.header("Origin", STUDIO).send().await.unwrap();
        let status = response.status().as_u16();
        (status, response.text().await.unwrap())
    };
    assert_eq!(ask(&broker, &live).await.0, 401);
    broker.sign_in().await;
    assert_eq!(ask(&broker, &live).await.0, 204);
    assert_eq!(ask(&broker, &format!("{LIVE}a%20b")).await.0, 400);
    broker.github.lock().unwrap().read_only = true;
    let (status, text) = ask(&broker, &live).await;
    assert_eq!(status, 403);
    assert!(text.contains("only people who can change this repository"));
    // The log names no page.
    let printed = broker.stop();
    assert!(printed.contains("/live 403") && !printed.contains("p_1"));
}
