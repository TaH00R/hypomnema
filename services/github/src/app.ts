/**
 * The page that ends a sign-in for the desktop or mobile app. It opens the app with a code that
 * works once, and only for the app that began. The code is shown too, because not every system
 * lets a page open an app.
 */
export function handOver(code: string | null, cookie: string): Response {
  const link = `hypomnema://signed-in${code ? `?code=${code}` : ""}`;
  const body = code
    ? `<h1>You are connected</h1>
<p>Go back to the Hypomnema app. If it does not open by itself, press the button.</p>
<p><a class="button" href="${link}">Open Hypomnema</a></p>
<details><summary>The button does nothing</summary>
<p>Copy this code into the app, under “Paste a code”. It works once, for ten minutes. Give it to nobody.</p>
<p><code>${code}</code></p></details>`
    : `<h1>Not connected</h1><p>You can close this page and go back to the Hypomnema app.</p>`;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Hypomnema</title>${code ? `<meta http-equiv="refresh" content="0;url=${link}">` : ""}
<style>
:root { color-scheme: light dark; }
body { max-width: 26rem; margin: 15vh auto 0; padding: 0 1.25rem; font: 1rem/1.5 system-ui, sans-serif; }
.button { display: inline-block; padding: 0.6rem 1.1rem; border-radius: 0.5rem; background: #0b655f; color: #fff; text-decoration: none; }
code { user-select: all; overflow-wrap: anywhere; }
</style></head><body><main>
${body}
</main></body></html>`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      "Set-Cookie": cookie,
    },
  });
}
