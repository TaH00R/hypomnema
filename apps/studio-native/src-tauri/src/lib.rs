//! Native shell around the web studio (D29).
//!
//! Page content reaches the system in two ways only: `save_file`, which always asks the person
//! where to, and links, which open in their browser. See `docs/THREAT_MODEL.md` (17).

#[cfg(target_os = "linux")]
mod appimage;

use base64::{Engine, engine::general_purpose::STANDARD};
use std::{io::Write, sync::Mutex};
use tauri::{
    AppHandle, Manager, Url, Webview, WebviewUrl, WebviewWindowBuilder, Wry,
    webview::{NewWindowResponse, PageLoadEvent},
};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::{FsExt, OpenOptions};
use tauri_plugin_opener::OpenerExt;

/// Players that the studio shows inside a page. The same as `PLAYERS` in the renderer.
const PLAYERS: [&str; 2] = ["www.youtube-nocookie.com", "player.vimeo.com"];

/// A sign-in code that the page has not taken yet, because it was still loading.
#[derive(Default)]
struct Code(Mutex<Option<String>>);

/// Saves a file where the person chooses. `false` if they chose nothing.
#[tauri::command]
async fn save_file(app: AppHandle, name: String, content: String) -> Result<bool, String> {
    let bytes = STANDARD.decode(content).map_err(|e| e.to_string())?;
    // Only a suggestion, but it should not point into another folder.
    let name = name.replace(['/', '\\'], "-");
    let (send, chosen) = std::sync::mpsc::channel();
    let dialog = app.dialog().file().set_file_name(name);
    dialog.save_file(move |path| _ = send.send(path));
    let save = move || {
        let Ok(Some(path)) = chosen.recv() else {
            return Ok(false);
        };
        let mut options = OpenOptions::new();
        options.write(true).create(true).truncate(true);
        let mut file = app.fs().open(path, options)?;
        file.write_all(&bytes)?;
        file.sync_all()?;
        Ok::<_, std::io::Error>(true)
    };
    let saved = tauri::async_runtime::spawn_blocking(save).await;
    saved.map_err(|e| e.to_string())?.map_err(|e| e.to_string())
}

#[derive(Debug, PartialEq)]
enum Target {
    /// Part of the studio.
    Here,
    /// For the person's browser or mail program.
    Outside,
    Nowhere,
}

fn target(url: &Url) -> Target {
    match (url.scheme(), url.host_str().unwrap_or_default()) {
        ("tauri", "localhost") | ("http" | "https", "tauri.localhost") => Target::Here,
        // Previews of pages and websites.
        ("about" | "blob", _) => Target::Here,
        ("https", host) if PLAYERS.contains(&host) => Target::Here,
        ("http" | "https" | "mailto", _) => Target::Outside,
        _ => Target::Nowhere,
    }
}

/// Whether the studio's own window may go to `url`. Opens other addresses elsewhere.
fn may_visit(app: &AppHandle, url: &Url) -> bool {
    let target = target(url);
    if target == Target::Outside {
        // Not here: on Android it waits for the thread that asks us.
        let (app, url) = (app.clone(), url.to_string());
        std::thread::spawn(move || {
            #[cfg(target_os = "linux")]
            if appimage::is_one() && appimage::run("xdg-open", &[url.as_ref()]) {
                return;
            }
            _ = app.opener().open_url(url, None::<&str>);
        });
    }
    target == Target::Here
}

/// The code in `hypomnema://signed-in?code=…`. Any page or program can open such a link.
fn read_code(url: &Url) -> Option<String> {
    let known = |c: char| c.is_ascii_alphanumeric() || c == '-' || c == '_';
    let (_, code) = url.query_pairs().find(|(key, _)| key == "code")?;
    let is_ours = url.scheme() == "hypomnema" && url.host_str() == Some("signed-in");
    (is_ours && code.len() == 43 && code.chars().all(known)).then(|| code.into_owned())
}

fn hand_code(page: &Webview) {
    if let Some(code) = page.state::<Code>().0.lock().unwrap().take() {
        // Only letters, digits, `-` and `_`; see `read_code`.
        _ = page.eval(format!(
            "window.hypomnemaCode = '{code}'; window.dispatchEvent(new Event('hypomnema-code'))"
        ));
    }
}

fn receive(app: &AppHandle, urls: &[Url], is_loaded: bool) {
    let Some(code) = urls.iter().find_map(read_code) else {
        return;
    };
    *app.state::<Code>().0.lock().unwrap() = Some(code);
    if let Some(window) = app.get_webview_window("main").filter(|_| is_loaded) {
        hand_code(window.as_ref());
    }
}

/// Opens the studio. Separate from `builder` so that a test can do more.
pub fn open(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    // An AppImage is not installed, so nobody else tells the system about our links.
    #[cfg(target_os = "linux")]
    if appimage::is_one() {
        // Writes the file that describes the app, but then fails; see `appimage`.
        _ = app.deep_link().register_all();
        let folder = app.path().data_dir()?.join("applications");
        appimage::run("update-desktop-database", &[folder.as_ref()]);
        let args = [
            "default",
            "hypomnema-studio-handler.desktop",
            "x-scheme-handler/hypomnema",
        ];
        appimage::run("xdg-mime", &args.map(AsRef::as_ref));
    }
    receive(
        app,
        &app.deep_link().get_current()?.unwrap_or_default(),
        false,
    );
    let handle = app.clone();
    app.deep_link()
        .on_open_url(move |event| receive(&handle, &event.urls(), true));

    let (visit, window) = (app.clone(), app.clone());
    let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
        .on_navigation(move |url| may_visit(&visit, url))
        .on_new_window(move |url, _| {
            if target(&url) == Target::Outside {
                may_visit(&window, &url);
            }
            NewWindowResponse::Deny
        })
        .on_page_load(|window, load| {
            if load.event() == PageLoadEvent::Finished {
                hand_code(window.as_ref());
            }
        });
    #[cfg(desktop)]
    let builder = builder.title("Hypomnema").inner_size(1200.0, 800.0);
    let window = builder.build()?;
    #[cfg(desktop)]
    save_before_closing(&window);
    #[cfg(mobile)]
    drop(window);
    Ok(())
}

/// The studio saves a moment after the last key. It must not lose what was written since.
#[cfg(desktop)]
fn save_before_closing(window: &tauri::WebviewWindow) {
    let closing = window.clone();
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            _ = closing.eval("window.dispatchEvent(new Event('hypomnema-closing'))");
            _ = closing.hide();
            let window = closing.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(800));
                _ = window.destroy();
            });
        }
    });
}

pub fn builder() -> tauri::Builder<Wry> {
    let builder = tauri::Builder::default();
    // Has to be the first. A browser that opens our link starts the app once more, and this
    // passes the link on to the one that is open.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
        if let Some(window) = app.get_webview_window("main") {
            _ = window.unminimize();
            _ = window.set_focus();
        }
    }));
    builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .manage(Code::default())
        .invoke_handler(tauri::generate_handler![save_file])
}

pub fn context() -> tauri::Context {
    tauri::generate_context!()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    builder()
        .setup(|app| open(app.handle()))
        .run(context())
        .expect("the studio could not start");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(text: &str) -> Url {
        text.parse().unwrap()
    }

    #[test]
    fn only_the_studio_opens_in_the_window() {
        for here in [
            "tauri://localhost/#a/b",
            "http://tauri.localhost/",
            "about:srcdoc",
            "https://www.youtube-nocookie.com/embed/abc",
        ] {
            assert_eq!(target(&url(here)), Target::Here, "{here}");
        }
        for outside in [
            "https://github.com/",
            "https://tauri.localhost.evil.example/",
            "http://localhost/",
            "mailto:ada@example.org",
        ] {
            assert_eq!(target(&url(outside)), Target::Outside, "{outside}");
        }
        for nowhere in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,x",
            "smb://x/y",
            "hypomnema://signed-in",
        ] {
            assert_eq!(target(&url(nowhere)), Target::Nowhere, "{nowhere}");
        }
    }

    #[test]
    fn only_a_plain_code_reaches_the_page() {
        let code = "aB3-_".repeat(9)[..43].to_owned();
        let link = |link: &str, code: &str| read_code(&url(&format!("{link}?code={code}")));
        assert_eq!(link("hypomnema://signed-in", &code), Some(code.clone()));
        assert_eq!(link("hypomnema://other", &code), None);
        assert_eq!(link("https://signed-in", &code), None);
        for bad in ["", "short", &"'".repeat(43), &format!("{}%27", &code[1..])] {
            assert_eq!(link("hypomnema://signed-in", bad), None, "{bad}");
        }
    }
}
