//! Connects the studio to GitHub.
//!
//! The browser only ever holds a random session cookie. The app secret and GitHub tokens
//! stay in this process, are never written to disk, and are never logged.
//! See D13 in `docs/DECISIONS.md` and rows 13 to 15 of `docs/THREAT_MODEL.md`.

mod config;
mod error;
mod github;
mod input;
mod live;
mod session;
mod site;

use std::sync::Arc;

use axum::{
    Json, Router,
    extract::{
        DefaultBodyLimit, MatchedPath, Path, Query, Request, State,
        ws::{WebSocketUpgrade, rejection::WebSocketUpgradeRejection},
    },
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    middleware::{self, Next},
    response::{AppendHeaders, IntoResponse, Redirect, Response},
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use tower_http::cors::CorsLayer;

use crate::{
    config::Config,
    error::Error,
    github::{GitHub, Head, Repository, Tree},
    input::{Blob, Blobs, Commit, Website, check_branch, check_id, check_oid, check_repository},
    live::{MAX_MESSAGE, Rooms, sit},
    session::Sessions,
    site::Site,
};

/// Enough for a lesson's worth of pictures at once.
const MAX_BODY: usize = 30 * 1024 * 1024;

struct App {
    config: Config,
    github: GitHub,
    sessions: Sessions,
    rooms: Rooms,
}

type Shared = State<Arc<App>>;

#[tokio::main]
async fn main() {
    // For local use. Real environment variables win over the file.
    dotenvy::dotenv().ok();
    let config = Config::from_env().unwrap_or_else(|problem| {
        eprintln!("cannot start: {problem}");
        std::process::exit(1);
    });
    let origin = HeaderValue::from_str(config.studio_origin()).expect("STUDIO_URL");
    let cors = CorsLayer::new()
        .allow_origin(origin)
        .allow_credentials(true)
        .allow_methods([Method::GET, Method::POST])
        .allow_headers([header::CONTENT_TYPE]);

    // Local only. A public deployment puts an HTTPS proxy in front.
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", config.port))
        .await
        .expect("port is free");
    println!("listening on {}", listener.local_addr().expect("address"));

    let app = Arc::new(App {
        config,
        github: GitHub::new(),
        sessions: Sessions::default(),
        rooms: Rooms::default(),
    });
    let router = Router::new()
        .route("/login", get(login))
        .route("/callback", get(callback))
        .route("/logout", post(logout))
        .route("/api/repositories", get(repositories))
        .route("/api/repositories/{owner}/{name}/head", get(head))
        .route("/api/repositories/{owner}/{name}/tree", get(tree))
        .route("/api/repositories/{owner}/{name}/files", post(files))
        .route(
            "/api/repositories/{owner}/{name}/blob",
            get(blob).post(add_blob),
        )
        .route("/api/repositories/{owner}/{name}/commits", post(commit))
        .route(
            "/api/repositories/{owner}/{name}/site",
            get(site).post(publish),
        )
        .route("/api/repositories/{owner}/{name}/live", get(live))
        .layer(DefaultBodyLimit::max(MAX_BODY))
        .route_layer(middleware::from_fn_with_state(app.clone(), guard))
        .layer(cors)
        .with_state(app);
    let stop = async {
        tokio::signal::ctrl_c().await.ok();
    };
    axum::serve(listener, router)
        .with_graceful_shutdown(stop)
        .await
        .expect("server");
}

/// Refuses changes requested by other sites and writes the log: route pattern and status
/// only, never addresses, bodies or headers.
async fn guard(State(app): Shared, route: MatchedPath, request: Request, next: Next) -> Response {
    let method = request.method().clone();
    let ours = app.is_studio(request.headers());
    // A separate task, because the server drops a request's own task when its page closes.
    // A commit already sent to GitHub must still be followed through and logged.
    let work = tokio::spawn(async move {
        let response = if method == Method::GET || ours {
            next.run(request).await
        } else {
            Error::forbidden("this request did not come from the studio").into_response()
        };
        println!("{method} {} {}", route.as_str(), response.status().as_u16());
        response
    });
    let mut response = work
        .await
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
    let headers = response.headers_mut();
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    // The callback address holds a one-time code that must not leak onward.
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    response
}

async fn login(State(app): Shared) -> Result<Response, Error> {
    let started = app.sessions.start_login().ok_or_else(|| {
        Error::github("too many people are signing in. Try again in a few minutes")
    })?;
    let mut url = reqwest::Url::parse(&app.config.github_url).expect("GITHUB_URL");
    url.set_path("/login/oauth/authorize");
    url.query_pairs_mut()
        .append_pair("client_id", &app.config.client_id)
        .append_pair("redirect_uri", &app.config.callback_url())
        .append_pair("state", &started.state)
        .append_pair("code_challenge", &started.challenge)
        .append_pair("code_challenge_method", "S256");
    // Lax, because the browser returns from GitHub, which is another site.
    let cookie = app.cookie("login", &started.browser, "Lax", 600);
    Ok((
        AppendHeaders([(header::SET_COOKIE, cookie)]),
        Redirect::to(url.as_str()),
    )
        .into_response())
}

#[derive(Deserialize)]
struct Callback {
    code: Option<String>,
    state: Option<String>,
}

async fn callback(
    State(app): Shared,
    headers: HeaderMap,
    Query(query): Query<Callback>,
) -> Result<Response, Error> {
    let expired = || Error::invalid("this sign-in link has expired. Connect to GitHub again");
    let browser = app.read_cookie(&headers, "login").ok_or_else(expired)?;
    let state = query.state.ok_or_else(expired)?;
    let verifier = app.sessions.finish_login(&state, &browser);
    let verifier = verifier.ok_or_else(expired)?;
    let clear = app.cookie("login", "", "Lax", 0);
    // The destination is fixed, so this can never send anyone to another site.
    let home = Redirect::to(&app.config.studio_url);
    let Some(code) = query.code else {
        // The person pressed Cancel on GitHub.
        return Ok((AppendHeaders([(header::SET_COOKIE, clear)]), home).into_response());
    };
    let exchange = app.github.exchange_code(&app.config, &code, &verifier);
    let token = exchange.await?;
    let id = app.sessions.create(token.access_token, token.lifetime);
    let session = app.cookie("session", &id, "Strict", token.lifetime.as_secs());
    let cookies = [(header::SET_COOKIE, clear), (header::SET_COOKIE, session)];
    Ok((AppendHeaders(cookies), home).into_response())
}

async fn logout(State(app): Shared, headers: HeaderMap) -> Result<Response, Error> {
    let id = app.read_cookie(&headers, "session");
    if let Some(token) = id.and_then(|id| app.sessions.remove(&id)) {
        // Signed out here either way; an unrevoked token still expires by itself.
        if app.github.revoke(&app.config, &token).await.is_err() {
            println!("a token could not be revoked");
        }
    }
    let clear = app.cookie("session", "", "Strict", 0);
    let cookies = AppendHeaders([(header::SET_COOKIE, clear)]);
    Ok((StatusCode::NO_CONTENT, cookies).into_response())
}

async fn repositories(
    State(app): Shared,
    headers: HeaderMap,
) -> Result<Json<Vec<Repository>>, Error> {
    let token = app.token(&headers)?;
    Ok(Json(app.github.repositories(&app.config, &token).await?))
}

#[derive(Deserialize)]
struct Branch {
    branch: String,
}

async fn head(
    State(app): Shared,
    headers: HeaderMap,
    Path((owner, name)): Path<(String, String)>,
    Query(Branch { branch }): Query<Branch>,
) -> Result<Json<Head>, Error> {
    let token = app.token(&headers)?;
    check_repository(&owner, &name)?;
    check_branch(&branch)?;
    let head = app.github.head(&app.config, &token, &owner, &name, &branch);
    Ok(Json(head.await?))
}

#[derive(Deserialize)]
struct AtCommit {
    commit: String,
}

async fn tree(
    State(app): Shared,
    headers: HeaderMap,
    Path((owner, name)): Path<(String, String)>,
    Query(AtCommit { commit }): Query<AtCommit>,
) -> Result<Json<Tree>, Error> {
    let token = app.token(&headers)?;
    check_repository(&owner, &name)?;
    check_oid(&commit)?;
    let tree = app.github.tree(&app.config, &token, &owner, &name, &commit);
    Ok(Json(tree.await?))
}

/// Changes nothing; a POST only because the list of files can be long.
async fn files(
    State(app): Shared,
    headers: HeaderMap,
    Path((owner, name)): Path<(String, String)>,
    Json(wanted): Json<Blobs>,
) -> Result<Json<Value>, Error> {
    let token = app.token(&headers)?;
    check_repository(&owner, &name)?;
    wanted.check()?;
    let texts = app
        .github
        .texts(&app.config, &token, &owner, &name, &wanted.blobs);
    Ok(Json(json!({ "texts": texts.await? })))
}

#[derive(Deserialize)]
struct ById {
    id: String,
}

async fn blob(
    State(app): Shared,
    headers: HeaderMap,
    Path((owner, name)): Path<(String, String)>,
    Query(ById { id }): Query<ById>,
) -> Result<Json<Value>, Error> {
    let token = app.token(&headers)?;
    check_repository(&owner, &name)?;
    check_oid(&id)?;
    let content = app.github.blob(&app.config, &token, &owner, &name, &id);
    Ok(Json(json!({ "content": content.await? })))
}

async fn add_blob(
    State(app): Shared,
    headers: HeaderMap,
    Path((owner, name)): Path<(String, String)>,
    Json(blob): Json<Blob>,
) -> Result<Json<Value>, Error> {
    let token = app.token(&headers)?;
    check_repository(&owner, &name)?;
    blob.check()?;
    let new = app
        .github
        .add_blob(&app.config, &token, &owner, &name, &blob.content);
    Ok(Json(json!({ "id": new.await? })))
}

async fn commit(
    State(app): Shared,
    headers: HeaderMap,
    Path((owner, name)): Path<(String, String)>,
    Json(commit): Json<Commit>,
) -> Result<Json<Value>, Error> {
    let token = app.token(&headers)?;
    check_repository(&owner, &name)?;
    commit.check()?;
    let new = app
        .github
        .commit(&app.config, &token, &owner, &name, &commit);
    Ok(Json(json!({ "head": new.await? })))
}

async fn site(
    State(app): Shared,
    headers: HeaderMap,
    Path((owner, name)): Path<(String, String)>,
) -> Result<Json<Site>, Error> {
    let token = app.token(&headers)?;
    check_repository(&owner, &name)?;
    let site = app.github.site(&app.config, &token, &owner, &name);
    Ok(Json(site.await?))
}

async fn publish(
    State(app): Shared,
    headers: HeaderMap,
    Path((owner, name)): Path<(String, String)>,
    Json(website): Json<Website>,
) -> Result<Json<Value>, Error> {
    let token = app.token(&headers)?;
    check_repository(&owner, &name)?;
    website.check()?;
    let published = app
        .github
        .publish(&app.config, &token, &owner, &name, &website);
    Ok(Json(published.await?))
}

#[derive(Deserialize)]
struct Seat {
    branch: String,
    page: String,
    lineage: String,
}

/// Joins the people who edit a page, if this person may change the repository.
async fn live(
    State(app): Shared,
    headers: HeaderMap,
    Path((owner, name)): Path<(String, String)>,
    Query(seat): Query<Seat>,
    upgrade: Result<WebSocketUpgrade, WebSocketUpgradeRejection>,
) -> Result<Response, Error> {
    // Browsers let any site open a connection, and send our cookie along.
    if !app.is_studio(&headers) {
        return Err(Error::forbidden(
            "this request did not come from the studio",
        ));
    }
    let token = app.token(&headers)?;
    check_repository(&owner, &name)?;
    check_branch(&seat.branch)?;
    check_id(&seat.page)?;
    check_id(&seat.lineage)?;
    let writer = app.github.writer(&app.config, &token, &owner, &name);
    let login = writer.await?;
    // GitHub ignores case in these two. A space can be in neither part.
    let room = format!("{owner}/{name}").to_ascii_lowercase();
    let room = format!("{room} {} {}", seat.branch, seat.page);
    // Browsers do not tell a page why a connection failed, so the studio also asks without one.
    let Ok(upgrade) = upgrade else {
        return Ok(StatusCode::NO_CONTENT.into_response());
    };
    let upgrade = upgrade.max_message_size(MAX_MESSAGE);
    let upgrade = upgrade.max_frame_size(MAX_MESSAGE);
    Ok(upgrade.on_upgrade(async move |socket| {
        if let Some(seat) = app.rooms.enter(&room, &login, seat.lineage) {
            sit(&app.rooms, &room, &login, seat, socket).await;
        }
    }))
}

impl App {
    fn is_studio(&self, headers: &HeaderMap) -> bool {
        let origin = headers.get(header::ORIGIN);
        origin.is_some_and(|o| o.as_bytes() == self.config.studio_origin().as_bytes())
    }

    fn token(&self, headers: &HeaderMap) -> Result<String, Error> {
        self.read_cookie(headers, "session")
            .and_then(|id| self.sessions.token(&id))
            .ok_or_else(Error::signed_out)
    }

    /// `__Host-` makes browsers insist on HTTPS and this exact host.
    fn cookie_name(&self, name: &str) -> String {
        let prefix = if self.config.is_https() {
            "__Host-"
        } else {
            ""
        };
        format!("{prefix}hypomnema_{name}")
    }

    fn cookie(&self, name: &str, value: &str, same_site: &str, max_age: u64) -> String {
        let name = self.cookie_name(name);
        let secure = if self.config.is_https() {
            "; Secure"
        } else {
            ""
        };
        format!("{name}={value}; Path=/; HttpOnly; SameSite={same_site}; Max-Age={max_age}{secure}")
    }

    fn read_cookie(&self, headers: &HeaderMap, name: &str) -> Option<String> {
        let name = self.cookie_name(name);
        headers
            .get_all(header::COOKIE)
            .iter()
            .filter_map(|value| value.to_str().ok())
            .flat_map(|value| value.split(';'))
            .filter_map(|pair| pair.trim().split_once('='))
            .find(|(key, _)| *key == name)
            .map(|(_, value)| value.to_owned())
    }
}
