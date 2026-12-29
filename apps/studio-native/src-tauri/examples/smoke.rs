//! Drives the real app to check that a page survives a restart:
//! `cargo run --example smoke`. Uses its own data folder, never the user's.

use std::{
    process::Command,
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

use tauri::Manager;

/// Each script returns "" until it is done, then a result.
const WRITE: &str = r#"(() => {
    const button = (name) => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === name);
    const editor = document.querySelector(".tiptap");
    const name = document.querySelector("dialog input");
    if (!editor && name && !window.named) {
        window.named = true;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(name, TITLE);
        name.dispatchEvent(new Event("input", { bubbles: true }));
        setTimeout(() => name.form.requestSubmit(), 100);
    }
    if (!editor) { if (!window.clicked && button("New page")) { window.clicked = true; button("New page").click(); } return ""; }
    if (!window.typed) {
        window.typed = true;
        editor.editor.commands.insertContent([
            { type: "paragraph", content: [{ type: "text", text: "Written natively" }] },
            { type: "equation", attrs: { latex: "a^2 + b^2" } },
        ]);
        return "";
    }
    const status = document.querySelector("[role=status]").textContent.trim();
    return status === "Saving…" ? "" : status;
})()"#;

const READ: &str = r#"(() => {
    const page = [...document.querySelectorAll("nav li button")].find((b) => b.textContent.trim() === TITLE);
    const editor = document.querySelector(".tiptap");
    if (!editor) { page?.click(); return ""; }
    if (!editor.querySelector(".katex")) return "";
    return [document.querySelector(".title").value, editor.querySelector("p").textContent,
        editor.querySelector("annotation").textContent].join(" | ");
})()"#;

fn main() {
    match std::env::args().nth(1).as_deref() {
        Some("write") => drive(WRITE),
        Some("read") => drive(READ),
        _ => {
            let title = format!("Smoke {}", std::process::id());
            assert_eq!(step("write", &title), "Saved on this device");
            let expected = format!("{title} | Written natively | a^2 + b^2");
            assert_eq!(step("read", &title), expected);
            println!("ok: the page survived a restart");
        }
    }
}

/// Runs the app in a new process, so nothing can survive in memory.
fn step(name: &str, title: &str) -> String {
    let program = std::env::current_exe().unwrap();
    let output = Command::new(program).args([name, title]).output().unwrap();
    let stdout = String::from_utf8(output.stdout).unwrap();
    let result = stdout.lines().find_map(|l| l.strip_prefix("result: "));
    let errors = String::from_utf8_lossy(&output.stderr);
    result
        .unwrap_or_else(|| panic!("{name} gave no result: {errors}"))
        .to_owned()
}

fn drive(script: &str) {
    let title = std::env::args().nth(2).unwrap();
    let script = script.replace("TITLE", &format!("{title:?}"));
    let mut context = studio_native::context();
    context.config_mut().identifier += ".smoke";
    studio_native::builder()
        .setup(move |app| {
            let app = app.handle().clone();
            studio_native::open(&app)?;
            let window = app.get_webview_window("main").unwrap();
            thread::spawn(move || {
                let deadline = Instant::now() + Duration::from_secs(40);
                let (send, results) = mpsc::channel::<String>();
                while Instant::now() < deadline {
                    thread::sleep(Duration::from_millis(200));
                    let send = send.clone();
                    let callback = move |json| _ = send.send(json);
                    window.eval_with_callback(&script, callback).unwrap();
                    let json = results.recv_timeout(Duration::from_secs(5));
                    let text = json.unwrap_or_default();
                    let text = text.trim_matches('"');
                    if !text.is_empty() && text != "null" {
                        println!("result: {text}");
                        return app.exit(0);
                    }
                }
                eprintln!("timed out");
                app.exit(1);
            });
            Ok(())
        })
        .run(context)
        .unwrap();
}
