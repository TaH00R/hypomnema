#!/bin/sh
# Makes the Android project, which is not kept in Git, with our icons and window
# instead of Tauri's.
set -eu
cd "$(dirname "$0")"
rm -rf src-tauri/gen/android
pnpm tauri android init --skip-targets-install --ci
cp -R src-tauri/icons/android/. src-tauri/gen/android/app/src/main/res/
cp src-tauri/android/MainActivity.kt src-tauri/gen/android/app/src/main/java/io/github/tah00r/hypomnema/
