use std::{
    collections::HashMap,
    sync::{Mutex, MutexGuard},
    time::{Duration, Instant},
};

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use sha2::{Digest, Sha256};

/// Keeps memory bounded if someone starts sign-ins in a loop.
const MAX_LOGINS: usize = 10_000;
const LOGIN_LIFETIME: Duration = Duration::from_secs(10 * 60);

/// Kept only in memory: restarting the service signs everyone out and leaves nothing on disk.
#[derive(Default)]
pub struct Sessions {
    logins: Mutex<HashMap<String, Login>>,
    sessions: Mutex<HashMap<String, Session>>,
}

struct Login {
    /// Ties the sign-in to the browser that started it.
    browser: String,
    verifier: String,
    expires: Instant,
}

struct Session {
    token: String,
    expires: Instant,
}

/// What the browser needs to start signing in.
pub struct Started {
    pub state: String,
    pub browser: String,
    pub challenge: String,
}

impl Sessions {
    /// Returns `None` if too many sign-ins are already waiting.
    pub fn start_login(&self) -> Option<Started> {
        let (state, browser, verifier) = (random(), random(), random());
        let now = Instant::now();
        let mut logins = lock(&self.logins);
        logins.retain(|_, login| login.expires > now);
        if logins.len() >= MAX_LOGINS {
            return None;
        }
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(&verifier));
        let login = Login {
            browser: browser.clone(),
            verifier,
            expires: now + LOGIN_LIFETIME,
        };
        logins.insert(state.clone(), login);
        Some(Started {
            state,
            browser,
            challenge,
        })
    }

    /// Returns the PKCE verifier. Each `state` works once, whether or not it succeeds.
    pub fn finish_login(&self, state: &str, browser: &str) -> Option<String> {
        let login = lock(&self.logins).remove(state)?;
        (login.browser == browser && login.expires > Instant::now()).then_some(login.verifier)
    }

    pub fn create(&self, token: String, lifetime: Duration) -> String {
        let id = random();
        let now = Instant::now();
        let mut sessions = lock(&self.sessions);
        sessions.retain(|_, session| session.expires > now);
        let expires = now + lifetime;
        sessions.insert(id.clone(), Session { token, expires });
        id
    }

    pub fn token(&self, id: &str) -> Option<String> {
        let sessions = lock(&self.sessions);
        let session = sessions.get(id)?;
        (session.expires > Instant::now()).then(|| session.token.clone())
    }

    pub fn remove(&self, id: &str) -> Option<String> {
        lock(&self.sessions).remove(id).map(|s| s.token)
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// 256 random bits, safe in URLs and cookies.
fn random() -> String {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).expect("system randomness");
    URL_SAFE_NO_PAD.encode(bytes)
}
