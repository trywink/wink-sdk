// The channels a page starts with, by the names it gives them, and how each one is reached.
import { Wink } from "./api.js";

export class PageChannels {
  #cloud;
  #link;
  #sealed;
  // By the page's name, the id everything of a channel is kept under; by that id, its settings.
  #ids = new Map();
  #entries = new Map();

  // `sealed`: the module of the encrypted transport, when any of them needs it.
  constructor(entries, { cloud, link, sealed }) {
    this.#cloud = cloud;
    this.#link = link;
    this.#sealed = sealed;
    for (const [name, entry] of Object.entries(entries)) {
      // Never flush an old queue to a different project that reuses its display name.
      const isOwn = entry?.relay && (entry.channel || cloud);
      const id = isOwn ? JSON.stringify([new URL(entry.relay).origin, entry.channel]) : name;
      this.#ids.set(name, id);
      this.#entries.set(id, entry);
    }
  }

  // The one of the page now: the one it says, or the first.
  current() {
    const [first] = this.#ids.values();
    return this.#ids.get(Wink.channel && String(Wink.channel())) ?? first;
  }

  *sealedChannels() {
    for (const [ch, entry] of this.#entries) if (entry?.relay && entry.channel) yield ch;
  }

  entry(ch) {
    return this.#entries.get(ch);
  }

  // Invitations never enter the cached configuration. A remote page pairs explicitly.
  transport(ch) {
    const entry = this.entry(ch);
    if (this.#cloud && entry?.relay === this.#cloud && !entry.channel) return this.#sealed.unlinkedTransport(this.#cloud);
    if (!this.#sealed || !entry?.relay || !entry.channel) return null;
    const transport = this.#sealed.sealedTransport(entry);
    this.#entries.set(ch, { ...entry, invitation: undefined });
    return transport;
  }

  // Pairs with the channel of a reference, in the place of `previous`. Null when it was not paired; `replaced` forgets the
  // other one. A provisional reference never changes the active draft/outbox scope.
  async bind(reference, via, previous) {
    const id = this.#sealed.referenceChannel(reference);
    const next = JSON.stringify([this.#cloud, id]);
    this.#entries.set(next, { relay: this.#cloud, channel: id });
    const transport = await via(next);
    if (!(await transport.pair(reference))) return null;
    await this.#link.save(id);
    this.#ids.set("cloud", next);
    const replacedID = this.entry(previous)?.channel;
    if (previous === next || !replacedID) return { next };
    const old = await via(previous);
    old.stop?.();
    // Its record is the other project's too.
    if (await this.#link.isElsewhere(replacedID)) return { next };
    return { next, replaced: () => old.forget?.() };
  }
}
