//! An AppImage brings its own libraries and tells every program it starts to use them too. That
//! breaks the system's own, such as the ones that open a browser. So we start those without it.

use std::{env, ffi::OsStr, process::Command};

pub fn is_one() -> bool {
    env::var_os("APPIMAGE").is_some() && env::var_os("APPDIR").is_some()
}

/// `value` without the paths inside `dir`. `None` if nothing is left.
fn without(value: &str, dir: &str) -> Option<String> {
    let inside = |path: &&str| {
        !path
            .strip_prefix(dir)
            .is_some_and(|p| p.is_empty() || p.starts_with('/'))
    };
    let left: Vec<_> = value.split(':').filter(inside).collect();
    left.iter()
        .any(|path| !path.is_empty())
        .then(|| left.join(":"))
}

fn system_command(name: &str) -> Command {
    let mut command = Command::new(name);
    let dir = env::var("APPDIR").unwrap_or_default();
    for (key, value) in env::vars_os() {
        let Some(value) = value
            .to_str()
            .filter(|v| !dir.is_empty() && v.contains(&dir))
        else {
            continue;
        };
        match without(value, &dir) {
            Some(value) => command.env(key, value),
            None => command.env_remove(key),
        };
    }
    command.env_remove("APPDIR").env_remove("APPIMAGE");
    command
}

/// Runs a program of the system to its end. Says whether it worked.
pub fn run(name: &str, args: &[&OsStr]) -> bool {
    system_command(name)
        .args(args)
        .status()
        .is_ok_and(|s| s.success())
}

#[cfg(test)]
mod tests {
    use super::without;

    #[test]
    fn only_paths_of_the_appimage_go() {
        let without = |value| without(value, "/tmp/.mount_Hy");
        assert_eq!(
            without("/tmp/.mount_Hy/usr/bin/:/usr/bin").as_deref(),
            Some("/usr/bin")
        );
        assert_eq!(
            without("/tmp/.mount_Hyx/bin:/bin").as_deref(),
            Some("/tmp/.mount_Hyx/bin:/bin")
        );
        assert_eq!(without("/tmp/.mount_Hy//usr/lib:"), None);
        assert_eq!(without("/tmp/.mount_Hy"), None);
    }
}
