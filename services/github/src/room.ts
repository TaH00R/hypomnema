import { DurableObject } from "cloudflare:workers";
import type { Env } from "./github.ts";

const MAX_PEOPLE = 20;
/** Then the browser comes back, and whether they may still change the repository is checked. */
const MAX_STAY = 60 * 60 * 1000;
/** Browsers say `ping` every 20 seconds, but only once a minute from a page in the background. */
const MAX_SILENCE = 130 * 1000;

interface Seat {
  /**
   * Names the shared document. Two documents made separately must never be merged, because that
   * would double every paragraph. So who comes later takes the document of this name.
   */
  lineage: string;
  since: number;
}

/**
 * Passes messages between people who edit the same page. It does not read or keep them: every
 * browser has the whole page, and GitHub has what was saved (D27). It sleeps between messages
 * while the connections stay open, so all it knows is attached to them.
 */
export class Room extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Answered without waking this object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  override async fetch(request: Request): Promise<Response> {
    const query = new URL(request.url).searchParams;
    const people = this.people();
    if (people.length >= MAX_PEOPLE) return new Response(null, { status: 503 });
    const { lineage } = people.length > 0 ? seatOf(people[0]!) : { lineage: query.get("lineage")! };
    const { 0: theirs, 1: ours } = new WebSocketPair();
    this.ctx.acceptWebSocket(ours);
    ours.serializeAttachment({ lineage, since: Date.now() } satisfies Seat);
    ours.send(JSON.stringify({ login: query.get("login"), lineage, others: people.length }));
    return new Response(null, { status: 101, webSocket: theirs });
  }

  /** Everyone who is still here. Ends connections that broke without a word, or are too old. */
  private people(): WebSocket[] {
    const now = Date.now();
    return this.ctx.getWebSockets().filter((socket) => {
      if (socket.readyState !== WebSocket.OPEN) return false;
      const { since } = seatOf(socket);
      const heard = this.ctx.getWebSocketAutoResponseTimestamp(socket)?.getTime() ?? since;
      if (now - since < MAX_STAY && now - heard < MAX_SILENCE) return true;
      socket.close(1000);
      return false;
    });
  }

  override webSocketMessage(from: WebSocket, message: string | ArrayBuffer) {
    if (typeof message === "string") return from.close(1003);
    const people = this.people();
    // Nobody may go on after their hour, or without a seat.
    if (!people.includes(from)) return;
    for (const person of people) if (person !== from) person.send(message);
  }

  override webSocketClose(socket: WebSocket) {
    socket.close();
  }
}

const seatOf = (socket: WebSocket) => socket.deserializeAttachment() as Seat;
