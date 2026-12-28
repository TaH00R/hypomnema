export type SaveStatus = { state: "saved" | "saving" } | { state: "failed"; reason: string };

/** Saves shortly after the last change. Saves never overlap, and a failed one stays pending. */
export class Autosave {
  #dirty = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #running: Promise<boolean> = Promise.resolve(true);

  constructor(
    private readonly save: () => Promise<void>,
    private readonly onStatus: (status: SaveStatus) => void,
    private readonly delay = 400,
  ) {}

  get dirty() {
    return this.#dirty;
  }

  changed() {
    this.#dirty = true;
    this.onStatus({ state: "saving" });
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => void this.flush(), this.delay);
  }

  /** Saves pending changes now. Resolves to false if they could not be saved. */
  flush(): Promise<boolean> {
    clearTimeout(this.#timer);
    this.#running = this.#running.then(async () => {
      if (!this.#dirty) return true;
      this.#dirty = false;
      try {
        await this.save();
        if (!this.#dirty) this.onStatus({ state: "saved" });
        return true;
      } catch (error) {
        this.#dirty = true;
        this.onStatus({ state: "failed", reason: errorText(error) });
        return false;
      }
    });
    return this.#running;
  }
}

export const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
