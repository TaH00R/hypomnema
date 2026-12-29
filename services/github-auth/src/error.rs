use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde_json::json;

/// An error as the studio sees it: a stable `code` and a readable message. Never holds
/// anything GitHub said about credentials.
#[derive(Debug)]
pub struct Error {
    status: StatusCode,
    code: &'static str,
    message: String,
    /// The branch's real head, when a commit was refused because it moved.
    current_head: Option<String>,
}

impl Error {
    fn new(status: StatusCode, code: &'static str, message: impl Into<String>) -> Self {
        Self {
            status,
            code,
            message: message.into(),
            current_head: None,
        }
    }

    pub fn invalid(message: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, "invalid", message)
    }

    pub fn signed_out() -> Self {
        let message = "connect to GitHub first";
        Self::new(StatusCode::UNAUTHORIZED, "signedOut", message)
    }

    pub fn forbidden(message: impl Into<String>) -> Self {
        Self::new(StatusCode::FORBIDDEN, "forbidden", message)
    }

    pub fn not_found() -> Self {
        let message = "that repository or branch does not exist, or HYPOMNEMA has no access to it";
        Self::new(StatusCode::NOT_FOUND, "notFound", message)
    }

    pub fn stale(current_head: String) -> Self {
        let message = "the branch has changed since you last loaded it";
        Self {
            current_head: Some(current_head),
            ..Self::new(StatusCode::CONFLICT, "stale", message)
        }
    }

    pub fn github(message: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_GATEWAY, "github", message)
    }
}

impl IntoResponse for Error {
    fn into_response(self) -> Response {
        let body = json!({
            "code": self.code,
            "message": self.message,
            "currentHead": self.current_head,
        });
        (self.status, Json(body)).into_response()
    }
}
