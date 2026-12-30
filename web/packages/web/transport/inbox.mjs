// What the computer sends to this browser: each envelope opened once, in its order, and kept before it is acknowledged.
import { READER_BEHIND, idTime } from "../sealed/ids.mjs";
import { openDelivery, pruneSeen } from "../sealed/index.mjs";

// The most envelopes kept for later, dated ahead of this device's clock.
const MOST_FUTURE = 64;

// Only signed inbox messages establish attendance. The relay reports connectivity alone.
export const relayHost = host => (host == null ? host : { connected: host.connected, since: host.since });

// `heard`: when a signal arrived, by this device's clock.
export function presentation(kind, document, heard = Date.now()) {
  if (kind === "presence") return { presence: document, host: { attendance: { ...document, heard } } };
  if (kind === "receipt") return { receipts: [document] };
  const entries = document.entries ?? [document];
  const steps = entries.filter(entry => entry.kind === "step");
  const receipts = steps.map(({ about, at, by, text }) => ({ id: about, state: "working", at, by, step: text }));
  return { entries, receipts };
}

export const inbox = ctx => new Inbox(ctx);

class Inbox {
  constructor(ctx) {
    this.ctx = ctx;
    this.store = ctx.store;
  }

  async load() {
    return (await this.store.get("inbox")) ?? { after: 0, seen: [], latestForgotten: null, future: [], presence: null };
  }

  // The number of the last envelope that was taken.
  async cursor() {
    return (await this.load()).after;
  }

  async restore() {
    const { presence, presenceHeard } = await this.load();
    if (presence) this.ctx.receive(presentation("presence", presence, presenceHeard ?? 0));
  }

  deliver(number, bytes) {
    return this.store.lock("inbox", async () => {
      if (!Number.isSafeInteger(number) || number < 1) throw new Error("delivery number");
      const state = await this.load();
      if (number <= state.after) return;
      const now = Date.now();
      Object.assign(state, pruneSeen(state.seen, state.latestForgotten, now));
      if (!(await this.take(state, bytes, now))) state.future = [...state.future, { bytes, arrived: now }].slice(-MOST_FUTURE);
      state.after = number;
      await this.store.put("inbox", state);
    });
  }

  retryFuture() {
    return this.store.lock("inbox", async () => {
      const state = await this.load();
      const now = Date.now();
      if (!state.future.length) return;
      const waiting = [];
      for (const item of state.future) {
        const isExpired = item.arrived + READER_BEHIND <= now;
        if (!isExpired && !(await this.take(state, item.bytes, now, item.arrived))) waiting.push(item);
      }
      state.future = waiting;
      await this.store.put("inbox", state);
    });
  }

  // False when it is dated ahead, and has to wait.
  async take(state, bytes, now, arrived = now) {
    const { ctx } = this;
    const result = await openDelivery(ctx.device, ctx.pin, bytes, { ...state, now });
    if (result.hold || result.drop === "stale") {
      const difference = idTime(result.id) - now;
      ctx.receive({ clock: { reason: result.hold ?? result.drop, id: result.id, sender: result.from, difference } });
    }
    if (result.hold) return false;
    if (!result.open) return true;

    const document = JSON.parse(result.document);
    if (!(await ctx.receive(presentation(result.kind, document, arrived)))) throw new Error("device storage full");
    if (result.kind === "presence") {
      state.presenceAt = result.presenceAt;
      state.presenceHeard = arrived;
      state.presence = document;
      ctx.receivedPresence?.();
    }
    state.seen.push(result.id);
    return true;
  }
}
