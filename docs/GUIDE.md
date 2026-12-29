# How Hypomnema works

Write lessons, sort them into chapters, and turn them into a website. Everything happens in the browser and is saved
there while you type. The course in these pictures is an example, and GitHub is imitated.

- [Write a lesson](#write-a-lesson)
- [Make a website](#make-a-website)
- [Save to GitHub and publish](#save-to-github-and-publish)
- [Write with others](#write-with-others)
- [Turn a repository of notes into lessons](#turn-a-repository-of-notes-into-lessons)
- [Go back to an earlier version](#go-back-to-an-earlier-version)
- [Keep a backup](#keep-a-backup)
- [Change how the app looks](#change-how-the-app-looks)

## Write a lesson

![Writing a page with formulas, a definition and a list](guide/demo-writing.gif)

1. Press **New page** and give it a name. The button beside it makes a chapter: a folder for pages and other
   chapters. The **+** beside a chapter adds a page to it.
2. Type. In an empty line, type `/` to insert something: a heading, list, checklist, table, code, equation, quote,
   divider, or a box such as a definition, theorem, proof, example, note, tip or warning.
3. For a formula, choose **Formula** (in a sentence) or **Equation** (on its own line) and write it as it looks, with
   buttons for fractions, roots and symbols. If you know LaTeX, type it between dollar signs, `$x^2$`, or press
   **Edit as code**.
4. To add a picture, choose **Picture** in the same menu, paste it, or drop it onto the page. Then describe it for
   people who cannot see it. Photos lose hidden details such as the place where they were taken.
5. To add a video, choose **Video** and paste a YouTube or Vimeo link, or choose an MP4 or WebM file of up to 20 MB.
   Readers' browsers contact YouTube or Vimeo only after a click.
6. To link to a website or another lesson, select some text and press **Ctrl+K**.
7. **Preview** shows the page as readers will see it.

| Writing | Preview |
| --- | --- |
| ![The editor](guide/editor.png) | ![The preview](guide/preview.png) |

![A lesson with a picture](guide/pictures.png)

The **⋯** beside a page or chapter renames, moves or deletes it.

### Simulations

Choose **Insert → Simulation** and pick one of the starting points, such as a curve, gradient descent or a thrown ball.
Readers move the sliders and see the result at once, in the preview and on your website.

![Adding a simulation and changing it](guide/demo-simulation.gif)

- **Change this simulation**, below it, opens its formulas, sliders and texts. If a formula has a mistake, the field turns
  red and says what is wrong.
- Write formulas as `2*x^2`, not `2x²`. `f'(x)` is the slope of your function.
- Readers without JavaScript, and pages made with "Save as web page", show the picture with your values, but no sliders.

## Make a website

![Choosing themes and browsing the website](guide/demo-website.gif)

1. Press **Website** at the bottom left.
2. Tick the pages you want on it. All others stay private and are not mentioned anywhere on the website.
3. Choose a layout, a theme and a color. A chapter can have its own color and introduction: press **⋯** beside it.
   Under **Logo** you can add a picture. It is shown beside the title and in the browser tab.
4. Look around in the preview, as a computer or a phone would show it.

![Choosing the pages of the website](guide/website.png)

Chapters become sections with their own menu. A page named “Home” opens the website.

### Layouts

| Layout | Good for | What it looks like |
|---|---|---|
| Cards | Courses | A card for each chapter |
| Contents list | Notes | Everything listed on the first page |
| Guide | Manuals | A menu of all pages stays beside the text |
| Research paper | Articles | One column, with authors and an abstract on top |

Every layout works with every theme. **Number chapters and sections** adds numbers such as 1.2 everywhere, and **Authors**
shows who wrote it.

![The guide layout](guide/layout-guide.png)

![The research paper layout](guide/layout-research.png)

| Modern | Minimal | Textbook |
| --- | --- | --- |
| ![Modern](guide/theme-modern.png) | ![Minimal](guide/theme-minimal.png) | ![Textbook](guide/theme-textbook.png) |

| Technical | Vivid |
| --- | --- |
| ![Technical](guide/theme-technical.png) | ![Vivid](guide/theme-vivid.png) |

**Download** gives you the whole website as a ZIP file, which works on any web host or straight from a folder.

## Save to GitHub and publish

![Saving to GitHub and publishing the website](guide/demo-publishing.gif)

1. Press **Save to GitHub** and choose a repository. You see every file that will change before anything is sent.
   Other files in the repository are not touched.
2. Press **Website**, then **Publish…**. You see every page that becomes public. Nothing happens until you confirm.
3. The first time, you may have to turn the website on at GitHub. The app shows you where.

| Before saving | Before publishing |
| --- | --- |
| ![The list of files before saving](guide/save-to-github.png) | ![The list of pages before publishing](guide/publish.png) |

To continue on another computer, open the workspace menu there and choose **Open from GitHub**.

> In a **public** repository anyone can read everything you save, including pages that are not on the website. GitHub's
> free plan offers websites only for public repositories.

## Write with others

People who can change the same repository on GitHub can write on one page at the same time.

1. Everyone opens the repository with **Open from GitHub**, and then the same page.
2. Everyone presses **Edit together** above the page. You see who is there and where they are writing.
3. Your browser keeps saving the page as before. Any one of you presses **Save to GitHub** when it is ready.

If your text was different when you joined, you see the text of the others. Yours is kept under **Earlier versions**, and
**Use mine for everyone** brings it back. If the connection is lost, keep writing: the changes come together later.
A new page has to be saved to GitHub once before others can open it.

> This needs the GitHub service at an address that everyone can reach. One that runs on your own computer only connects
> windows on that computer.

## Turn a repository of notes into lessons

![Choosing notes, checking the report and reading a lesson](guide/demo-import.gif)

1. Press **Open from GitHub** and choose a repository that has Markdown notes (`.md` files).
2. Tick the notes you want. Folders become chapters.
3. Press **Create lessons**. If something could not be taken over exactly, a list tells you what to check.
4. Edit as usual, then press **Save to GitHub**. The lessons go into the same repository, in a folder of their own. Your
   notes, code and other files are not changed.

All lessons start private. Changing a note later does not change its lesson.

For a single note on your computer, use the **Open file** button beside **New page**.

## Go back to an earlier version

![Earlier versions of a page](guide/versions.png)

While you write, the page is kept as it was, at most every ten minutes. Open the page's **⋯** menu and choose
**Earlier versions**. Restoring one keeps the current page as a version too, so you can change your mind.

Deleted pages are in the workspace menu under **Deleted pages**. Earlier versions and deleted pages exist only in this
browser.

## Keep a backup

![The workspace menu](guide/workspace-menu.png)

The **⋯** beside the workspace's name has **Download backup**, which saves all pages in one file, and **Open backup**,
which opens it as a new workspace. A browser can lose its data, so save to GitHub or download a backup now and then.

## Change how the app looks

![Dark mode with the Ocean theme](guide/app-themes.png)

The palette at the top has five themes, each light or dark. This is only for you; the website has its own themes.

It works on a phone too:

<img src="guide/phone.png" alt="A lesson on a phone" width="260">

---

`pnpm guide` makes all pictures on this page again from the real app.
