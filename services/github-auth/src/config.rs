use std::env;

/// Settings from the environment. Has no `Debug`, so the secret cannot be printed by accident.
pub struct Config {
    pub client_id: String,
    pub client_secret: String,
    /// Address of this service as browsers see it, without a trailing slash.
    pub public_url: String,
    /// The only site allowed to use this service, and where people return after signing in.
    pub studio_url: String,
    pub github_url: String,
    pub github_api_url: String,
    pub port: u16,
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        let required = |name: &str| match env::var(name) {
            Ok(value) if !value.trim().is_empty() => Ok(value.trim().to_owned()),
            _ => Err(format!("{name} is not set")),
        };
        let optional = |name: &str, default: &str| {
            let value = env::var(name).unwrap_or_else(|_| default.to_owned());
            value.trim().trim_end_matches('/').to_owned()
        };
        Ok(Self {
            client_id: required("GITHUB_CLIENT_ID")?,
            client_secret: required("GITHUB_CLIENT_SECRET")?,
            public_url: optional("PUBLIC_URL", "http://localhost:8787"),
            studio_url: optional("STUDIO_URL", "http://localhost:5173"),
            github_url: optional("GITHUB_URL", "https://github.com"),
            github_api_url: optional("GITHUB_API_URL", "https://api.github.com"),
            port: optional("PORT", "8787")
                .parse()
                .map_err(|_| "PORT is not a port number".to_owned())?,
        })
    }

    pub fn callback_url(&self) -> String {
        format!("{}/callback", self.public_url)
    }

    /// The studio's origin: its address without any path.
    pub fn studio_origin(&self) -> &str {
        let host = self.studio_url.find("://").map_or(0, |i| i + 3);
        let end = self.studio_url[host..].find('/');
        &self.studio_url[..end.map_or(self.studio_url.len(), |i| host + i)]
    }

    pub fn is_https(&self) -> bool {
        self.public_url.starts_with("https://")
    }
}
