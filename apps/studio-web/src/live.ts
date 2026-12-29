import { parsePage, splitPage } from "@hypomnema/core";
import { getSchema } from "@tiptap/core";
import { updateYFragment } from "@tiptap/y-tiptap";
import { useSyncExternalStore } from "react";
import { applyAwarenessUpdate, Awareness, encodeAwarenessUpdate, removeAwarenessStates } from "y-protocols/awareness";
import * as Y from "yjs";
import { pageContent } from "./blocks";
import { extensions } from "./extensions";
import { checkLive, GitHubError, openLive, type Place } from "./github";
import { newId } from "./ids";
import { hasProgram, type ImagePlace } from "./images";
import { getFile, putFile } from "./store";

// Several people write in one page (D27). Every browser holds the whole page and keeps saving it
// as before; the service only passes messages on.

/** The first byte of a message. */
const Kind = { ask: 0, update: 1, people: 2, askFile: 3, file: 4, noFile: 5 } as const;

/** Dark enough for white letters. */
const COLORS = ["#b42318", "#1d4ed8", "#047857", "#7c3aed", "#b45309", "#0f766e", "#be185d", "#4338ca"];
const MAX_FILE = 28 * 1024 * 1024;
/** The service ends connections it has not heard from for two minutes. */
const PING = 20_000;
const FILE_NAME = /^[\w-][\w.-]*\.(png|jpe?g|gif|webp|svg|mp4|webm)$/i;

export interface Person {
  name: string;
  color: string;
}

export interface LiveState {
  /** `joining`: others are here, and their text will replace this one in a moment. */
  status: "connecting" | "joining" | "on" | "refused";
  /** Everyone else on this page. */
  people: Person[];
  reason?: string;
  /** The person has to sign in first. */
  signedOut?: boolean;
}

interface Options extends ImagePlace {
  page: string;
  source: string;
  link: Place;
  /** Others had a different text. Has to save this one, call `take`, and show the page again. */
  onReplaced: (take: () => void) => Promise<void>;
}

interface Next {
  doc: Y.Doc;
  lineage: string;
  isTaken: boolean;
}

const schema = getSchema(extensions());
/** Studios that know different blocks must not meet: one would remove what it does not know. */
const schemaText = JSON.stringify(
  [schema.nodes, schema.marks].map((types) =>
    Object.values(types).map(({ name, spec }) => [name, spec["content"], Object.keys(spec.attrs ?? {}).sort()]),
  ),
);

async function roomOf(page: string): Promise<string> {
  const text = new TextEncoder().encode(`${schemaText}\n${page}`);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", text));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const contentOf = (doc: Y.Doc) => doc.getXmlFragment("content");
const pageOf = (doc: Y.Doc) => doc.getMap<string>("page");

export class Live {
  doc = new Y.Doc();
  awareness = new Awareness(this.doc);
  user: Person = { name: "Someone", color: COLORS[0]! };
  state: LiveState = { status: "connecting", people: [] };
  /** What the editor saved last. Any other text in the store came from elsewhere. */
  savedSource: string;
  /** The text that was here before that of others took its place. */
  mine: string | undefined;

  /** Lets the editor take note of where the cursor is, before others change the text around it. */
  settle: (() => void) | undefined;

  /** Names the document `doc` descends from. */
  #lineage: string = newId("n");
  /** The text of others, until all of it is here. */
  #next: Next | undefined;
  #socket: WebSocket | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #tries = 0;
  #ended = false;
  #listeners = new Set<() => void>();
  #files = new Map<string, { wake: () => void; source?: string; found: Promise<string | undefined> }>();

  constructor(readonly options: Options) {
    this.savedSource = options.source;
    this.set(options.source);
    this.#follow();
    window.addEventListener("online", this.#connect);
    window.addEventListener("pagehide", this.#leave);
    void this.#connect();
  }

  get fragment() {
    return contentOf(this.doc);
  }
  get title() {
    return pageOf(this.doc).get("title") ?? "";
  }
  set title(title: string) {
    if (title !== this.title) pageOf(this.doc).set("title", title);
  }
  /** The block that a page without any gets. The same for everyone, or it would look changed. */
  get emptyId() {
    return `b_${this.options.page}`;
  }

  /** Changes the text to that of `source`, for everyone. */
  set(source: string) {
    const { doc } = this;
    const node = schema.nodeFromJSON(pageContent(splitPage(source).blocks, this.emptyId));
    doc.transact(() => {
      updateYFragment(doc, contentOf(doc), node, { mapping: new Map(), isOMark: new Map() });
      this.title = parsePage(source).title;
    });
  }

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  /** Shows this person's name to others. */
  announce() {
    this.awareness.setLocalStateField("user", this.user);
  }

  end() {
    this.#leave();
    this.#ended = true;
    window.removeEventListener("online", this.#connect);
    window.removeEventListener("pagehide", this.#leave);
    clearTimeout(this.#timer);
    this.#socket?.close();
    this.awareness.destroy();
    this.doc.destroy();
    for (const { wake } of this.#files.values()) wake();
  }

  /** Tries again after the person has signed in. */
  retry() {
    this.#show({ status: "connecting", reason: undefined, signedOut: false });
    void this.#connect();
  }

  /** Gets a picture or video that this page shows from the others, and stores it. */
  fetchFile = (file: string): Promise<string | undefined> => {
    const known = this.#files.get(file);
    if (known) return known.found;
    if (!FILE_NAME.test(file)) return Promise.resolve(undefined);
    const wanted = { wake: () => {}, found: Promise.resolve(undefined) as Promise<string | undefined> };
    this.#files.set(file, wanted);
    wanted.found = this.#search(file);
    return wanted.found;
  };

  async #search(file: string) {
    const wanted = this.#files.get(file)!;
    const pause = (time: number) =>
      new Promise<void>((done) => {
        const timer = setTimeout(done, time);
        wanted.wake = () => (clearTimeout(timer), done());
      });
    for (let wait = 500; !this.#ended; wait = Math.min(wait * 2, 60_000)) {
      for (const to of this.#others()) {
        this.#send(Kind.askFile, text(JSON.stringify({ file, to })));
        // A large file takes long. Who does not have it says so at once.
        await pause(60_000);
        if (wanted.source !== undefined) return wanted.source;
      }
      await pause(wait);
    }
    return undefined;
  }

  #others = () => [...this.awareness.getStates().keys()].filter((id) => id !== this.awareness.clientID);

  #show(change: Partial<LiveState>) {
    this.state = { ...this.state, ...change };
    for (const listener of this.#listeners) listener();
  }

  /** Passes on what changes in `doc`, and shows who is here. */
  #follow() {
    const { doc, awareness } = this;
    doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin !== this) this.#send(Kind.update, update);
    });
    // The editor draws the cursors of others in a timer that it sets after this one.
    awareness.on("change", () => setTimeout(() => this.settle?.()));
    awareness.on("update", (_: unknown, origin: unknown) => {
      if (origin !== this) this.#sendPresence();
      const people = new Map<string, Person>();
      for (const [id, { user }] of awareness.getStates()) {
        if (id !== awareness.clientID && typeof user?.name === "string") people.set(user.name, colored(user.name));
      }
      this.#show({ people: [...people.values()] });
    });
  }

  #sendPresence() {
    this.#send(Kind.people, encodeAwarenessUpdate(this.awareness, [this.awareness.clientID]));
  }

  #leave = () => removeAwarenessStates(this.awareness, [this.awareness.clientID], "leaving");

  #connect = async () => {
    clearTimeout(this.#timer);
    const room = await roomOf(this.options.page);
    if (this.#socket || this.#ended) return;
    const socket = openLive(this.options.link, room, this.#lineage);
    this.#socket = socket;
    socket.binaryType = "arraybuffer";
    let isGreeted = false;
    let isAnswered = true;
    const pings = setInterval(() => {
      if (socket.readyState !== WebSocket.OPEN) return;
      // A connection can break without either side being told.
      if (!isAnswered) return socket.close();
      isAnswered = false;
      socket.send("ping");
    }, PING);
    socket.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
      isAnswered = true;
      if (this.#ended || data === "pong") return;
      try {
        if (typeof data !== "string") return this.#receive(new Uint8Array(data));
        isGreeted = true;
        this.#welcome(JSON.parse(data));
      } catch {
        // Not something this studio sends. Coming back gets the whole text again.
        socket.close();
      }
    };
    socket.onclose = () => {
      clearInterval(pings);
      this.#socket = undefined;
      if (this.#ended) return;
      if (!this.#next?.isTaken) this.#next = undefined;
      removeAwarenessStates(this.awareness, this.#others(), this);
      this.#show({ status: "connecting", people: [] });
      void this.#retry(room, isGreeted);
    };
  };

  async #retry(room: string, isGreeted: boolean) {
    if (!isGreeted) {
      // Browsers do not say why a connection failed.
      try {
        await checkLive(this.options.link, room, this.#lineage);
        this.#show({ reason: "there is no space for more people" });
      } catch (error) {
        const { code, message } = error as GitHubError;
        if (this.#ended) return;
        const signedOut = code === "signedOut";
        if (signedOut || code === "forbidden" || code === "notFound") {
          return this.#show({ status: "refused", reason: message, signedOut });
        }
        this.#show({ reason: message });
      }
    }
    if (this.#ended) return;
    const wait = Math.min(1000 * 2 ** this.#tries++, 30_000);
    clearTimeout(this.#timer);
    this.#timer = setTimeout(this.#connect, wait * (0.5 + Math.random() / 2));
  }

  #welcome({ login, lineage, others }: { login: string; lineage: string; others: number }) {
    this.user = colored(login);
    if (lineage === this.#lineage) return this.#start(others > 0);
    this.#next = { doc: new Y.Doc(), lineage, isTaken: false };
    this.#show({ status: "joining" });
    this.#send(Kind.ask, Y.encodeStateVector(this.#next.doc));
    // Whoever is still listed may have just left.
    const { doc } = this.#next;
    this.#timer = setTimeout(() => this.#next?.doc === doc && !this.#next.isTaken && this.#socket?.close(), 3000);
  }

  #start(hasOthers: boolean) {
    this.#tries = 0;
    this.#show({ status: "on", reason: undefined });
    if (hasOthers) {
      // Both sides may have written while the connection was lost.
      this.#send(Kind.update, Y.encodeStateAsUpdate(this.doc));
      this.#send(Kind.ask, Y.encodeStateVector(this.doc));
    }
    this.announce();
  }

  #receive(message: Uint8Array) {
    const body = message.subarray(1);
    if (!this.#next) this.settle?.();
    switch (message[0]) {
      case Kind.update:
        if (!this.#next) return Y.applyUpdate(this.doc, body, this);
        Y.applyUpdate(this.#next.doc, body);
        // The title is part of the first change, so with it all earlier ones are here.
        if (pageOf(this.#next.doc).has("title") && !this.#next.doc.store.pendingStructs) this.#replace(this.#next);
        return;
      case Kind.ask:
        if (this.#next) return;
        this.#send(Kind.update, Y.encodeStateAsUpdate(this.doc, body));
        return this.#sendPresence();
      case Kind.people:
        return this.#next ? undefined : applyAwarenessUpdate(this.awareness, body, this);
      case Kind.askFile:
        return void this.#sendFile(JSON.parse(new TextDecoder().decode(body)));
      case Kind.noFile:
        return this.#files.get(new TextDecoder().decode(body))?.wake();
      case Kind.file: {
        const end = body.indexOf(0);
        return void this.#storeFile(
          new TextDecoder().decode(body.subarray(0, end)),
          new TextDecoder().decode(body.subarray(end + 1)),
        );
      }
    }
  }

  #replace(next: Next) {
    if (next.isTaken) return;
    next.isTaken = true;
    const take = () => {
      if (this.#ended) return;
      this.awareness.destroy();
      this.doc.destroy();
      this.doc = next.doc;
      this.awareness = new Awareness(this.doc);
      this.#lineage = next.lineage;
      this.#next = undefined;
      this.#follow();
      if (this.#socket) this.#start(true);
    };
    this.options.onReplaced(take).catch((error: Error) => {
      this.#show({ status: "refused", reason: error.message });
      this.end();
    });
  }

  async #sendFile({ file, to }: { file: string; to: number }) {
    if (to !== this.awareness.clientID) return;
    const { workspace, folder } = this.options;
    // Only what this page shows: the rest of the workspace is not shared.
    const uses = (node: unknown) => node instanceof Y.XmlElement && node.getAttribute("file") === file;
    const isUsed = !this.fragment.createTreeWalker(uses).next().done;
    const stored = isUsed ? await getFile(workspace, `${folder}/${file}`) : undefined;
    if (stored) this.#send(Kind.file, text(`${file}\0${stored.source}`));
    else this.#send(Kind.noFile, text(file));
  }

  async #storeFile(file: string, source: string) {
    const wanted = this.#files.get(file);
    if (!wanted || wanted.source !== undefined || source.length > MAX_FILE) return;
    const isSvg = /\.svg$/i.test(file);
    if (isSvg ? hasProgram(source) : !/^[A-Za-z0-9+/]+={0,2}$/.test(source)) return;
    const { workspace, folder } = this.options;
    try {
      await putFile(workspace, `${folder}/${file}`, source);
      wanted.source = source;
    } finally {
      wanted.wake();
    }
  }

  #send(kind: number, body: Uint8Array) {
    // Otherwise it is part of what `#start` sends.
    if (this.#socket?.readyState !== WebSocket.OPEN) return;
    const message = new Uint8Array(body.length + 1);
    message[0] = kind;
    message.set(body, 1);
    this.#socket.send(message);
  }
}

const text = (text: string) => new TextEncoder().encode(text);

function colored(name: string): Person {
  let sum = 0;
  for (const letter of name.toLowerCase()) sum = (sum * 31 + letter.codePointAt(0)!) % 65_521;
  return { name: name.slice(0, 40), color: COLORS[sum % COLORS.length]! };
}

const nothing = { subscribe: () => () => {}, state: undefined };
export function useLive(live: Live | undefined): LiveState | undefined {
  const { subscribe } = live ?? nothing;
  return useSyncExternalStore(subscribe, () => live?.state);
}

const KEY = "edit-together:";
export const isTogether = (workspace: string) => localStorage.getItem(KEY + workspace) !== null;
export function setTogether(workspace: string, on: boolean) {
  if (on) localStorage.setItem(KEY + workspace, "on");
  else localStorage.removeItem(KEY + workspace);
}
