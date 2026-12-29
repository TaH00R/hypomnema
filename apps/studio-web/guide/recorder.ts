import type { Locator, Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const OUTPUT = new URL("../../../docs/guide/", import.meta.url).pathname;

/** Makes an animation from single pictures, which stay sharp, unlike a video of the browser. */
export class Recorder {
  private frames: { file: string; seconds: number }[] = [];
  private constructor(
    private readonly page: Page,
    private readonly folder: string,
  ) {}

  static async start(page: Page) {
    return new Recorder(page, await mkdtemp(join(tmpdir(), "hypomnema-guide-")));
  }

  async show(seconds: number) {
    const file = join(this.folder, `${this.frames.length}.png`);
    await this.page.screenshot({ path: file });
    this.frames.push({ file, seconds });
  }

  /** Shows where it presses. */
  async click(target: Locator, after = 0.9) {
    await target.scrollIntoViewIfNeeded();
    const { x, y, width, height } = (await target.boundingBox())!;
    await this.page.evaluate(
      ([x, y]) => {
        const dot = document.createElement("div");
        dot.id = "guide-dot";
        // A popover is above dialogs too.
        dot.popover = "manual";
        dot.style.cssText = `position:fixed;left:${x! - 13}px;top:${y! - 13}px;width:26px;height:26px;margin:0;padding:0;border:3px solid #e8590c;border-radius:50%;background:rgb(232 89 12 / .3);pointer-events:none`;
        document.body.append(dot);
        dot.showPopover();
      },
      [x + Math.min(width / 2, 80), y + height / 2],
    );
    await this.show(0.6);
    await this.page.evaluate(() => document.getElementById("guide-dot")?.remove());
    await target.click();
    await this.page.waitForTimeout(350);
    await this.show(after);
  }

  async type(text: string, after = 0.6) {
    for (let i = 0; i < text.length; i += 3) {
      await this.page.keyboard.type(text.slice(i, i + 3));
      await this.show(0.09);
    }
    this.frames.at(-1)!.seconds = after;
  }

  async press(key: string, after = 0.5) {
    await this.page.keyboard.press(key);
    await this.page.waitForTimeout(120);
    await this.show(after);
  }

  async save(name: string) {
    const list = this.frames.map(({ file, seconds }) => `file '${file}'\nduration ${seconds}`);
    // The last picture counts only if it is named again.
    const text = [...list, `file '${this.frames.at(-1)!.file}'`].join("\n");
    await writeFile(join(this.folder, "list.txt"), text);
    const filter =
      "scale=1000:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];" +
      "[b][p]paletteuse=dither=none:diff_mode=rectangle";
    const input = ["-f", "concat", "-safe", "0", "-i", join(this.folder, "list.txt")];
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...input, "-vf", filter, "-fps_mode", "vfr", join(OUTPUT, `${name}.gif`)]);
    await rm(this.folder, { recursive: true });
  }
}
