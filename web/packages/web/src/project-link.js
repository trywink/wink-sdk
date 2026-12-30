// Which channel of Wink Cloud each project served at this address goes to, kept in this browser.
import { savedLink, store } from "./store.js";

export class ProjectLink {
  #shared;
  #key;

  constructor(cloud, project) {
    const isServer = typeof cloud === "string" && cloud.startsWith("https://") && new URL(cloud).origin === cloud;
    if (!isServer || cloud.includes("*")) throw new Error("Invalid Wink Cloud origin");
    if (project !== undefined && (typeof project !== "string" || !project)) throw new Error("Invalid Wink project");
    // Each project served at this address has its own channel.
    this.#shared = "wink-cloud-channel:" + cloud;
    this.#key = project ? this.#shared + "#" + project : this.#shared;
  }

  // The channel it was linked to, written again wherever it was missing.
  async restore() {
    const id = await savedLink.get(this.#key);
    if (id) await savedLink.set(this.#key, id);
    return id;
  }

  save(id) {
    return savedLink.set(this.#key, id);
  }

  // Whether another project of this address goes to a channel.
  async isElsewhere(id) {
    const isLink = key => key === this.#shared || String(key).startsWith(this.#shared + "#");
    for (const key of new Set(await store.keys())) if (key !== this.#key && isLink(key) && (await savedLink.get(key)) === id) return true;
    return false;
  }
}
