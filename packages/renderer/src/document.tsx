import type { Page } from "@hypomnema/core";
import { renderToStaticMarkup } from "react-dom/server";
import type { FindImage } from "./images";
import { PageView } from "./PageView";

/** No scripts and no network: everything the page needs is inside the file. */
const POLICY = "default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:; media-src data:";

/**
 * Renders a complete page that needs no JavaScript. Gives the same text in Node and in a
 * browser. `css` must be trusted; it is not escaped.
 */
export function renderDocument(
  page: Page,
  css: string,
  findImage: FindImage = () => undefined,
): string {
  return (
    "<!doctype html>\n" +
    renderToStaticMarkup(
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <meta httpEquiv="Content-Security-Policy" content={POLICY} />
          <meta name="viewport" content="width=device-width" />
          <title>{page.title}</title>
          <style dangerouslySetInnerHTML={{ __html: css }} />
        </head>
        <body>
          <main>
            <PageView page={page} findImage={findImage} />
          </main>
        </body>
      </html>,
    ) +
    "\n"
  );
}
