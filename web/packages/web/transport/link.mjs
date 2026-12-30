// Links this browser with a computer by a code, through Wink Cloud (docs/PROTOCOL.md).
import { commitment, decodeBase64, encodeBase64, malformed, number, open, P384, publicKey, transcript } from "./link-agreement.mjs";

const { subtle } = globalThis.crypto;
const FIRST_WAIT = 2000;
const LONGEST_WAIT = 15000;
const CANCEL_TIME = 10000;

// The invitation the computer gives for a code. `confirm` shows a number and resolves once the person says that the
// computer shows the same one; until then nothing is asked for, or opened.
export async function exchange(address, code, name, confirm, signal) {
  const { origin, protocol } = new URL(address);
  if (protocol !== "https:" || !/^[0-9]{6}$/.test(code)) throw new Error("Invalid link");
  return new LinkExchange({ origin, code, name: plainName(name), signal }).run(confirm);
}

// What the relay and the computer take as a name.
function plainName(name) {
  const visible = name.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, "").slice(0, 64);
  return visible.replace(/[\ud800-\udbff]$/, "").trim() || "Browser";
}

class LinkExchange {
  constructor({ origin, code, name, signal }) {
    this.origin = origin;
    this.code = code;
    this.name = name;
    this.signal = signal;
  }

  async run(confirm) {
    this.keys = await subtle.generateKey(P384, false, ["deriveBits"]);
    this.deviceKey = new Uint8Array(await subtle.exportKey("raw", this.keys.publicKey));
    const claim = await this.post("claim", { version: 3, code: this.code, name: this.name, publicKey: encodeBase64(this.deviceKey) });
    if (!claim?.ticket || typeof claim.ticket !== "string") throw malformed("Invalid ticket");
    this.ticket = claim.ticket;
    try {
      const { hostKey, agreed } = await this.agree(claim.commitment);
      await this.confirmed(confirm, await number(agreed));
      return await this.reference(hostKey, agreed);
    } catch (error) {
      // Unless it is the relay that ended it, it and the computer are told.
      if (!error?.linkStatus) this.cancel();
      throw error;
    }
  }

  // The computer's values are fixed before it, or the relay, can know this browser's nonce.
  async agree(promise) {
    const promised = encodeBase64(decodeBase64(promise, 32));
    const deviceNonce = crypto.getRandomValues(new Uint8Array(32));
    await this.ask("nonce", { nonce: encodeBase64(deviceNonce) });
    const peer = await this.ask("peer");
    const host = await publicKey(peer.publicKey);
    const hostNonce = decodeBase64(peer.nonce, 32);
    const isPromised = encodeBase64(await commitment(host.raw, hostNonce)) === promised;
    if (!isPromised) throw Object.assign(new Error("Not the computer"), { code: "bad_commitment" });
    const { origin, code, name, deviceKey } = this;
    const agreed = await transcript({ origin, code, name, hostKey: host.raw, hostNonce, deviceKey, deviceNonce });
    return { hostKey: host.key, agreed };
  }

  async confirmed(confirm, shown) {
    this.signal.throwIfAborted();
    await new Promise((resolve, reject) => {
      this.signal.addEventListener("abort", () => reject(this.signal.reason), { once: true });
      confirm(shown).then(resolve, reject);
    });
  }

  async reference(hostKey, agreed) {
    const { box } = await this.ask("result");
    const reference = await open(box, this.keys.privateKey, hostKey, agreed).catch(() => {
      throw malformed("Malformed box");
    });
    this.signal.throwIfAborted();
    return reference;
  }

  cancel() {
    const options = { keepalive: true, signal: AbortSignal.timeout(CANCEL_TIME) };
    this.post("cancel", { ticket: this.ticket }, options).catch(() => {
      // The code runs out by itself.
    });
  }

  // The requests.

  // Null when the relay has no answer yet.
  async post(path, body, options = { signal: this.signal }) {
    const response = await fetch(new URL("/v2/link/" + path, this.origin), {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
      ...options,
    });
    if (response.status === 202) return null;
    if (response.status === 200) return response.json();
    const data = await response.json().catch(() => null);
    throw Object.assign(new Error("Link unavailable"), { linkStatus: response.status, code: data?.error });
  }

  // Asked for again until the relay has it. The network, or the relay for a moment, end nothing: the code is good until
  // the relay says otherwise or the sheet closes.
  async ask(path, values) {
    let wait = FIRST_WAIT;
    while (true) {
      this.signal.throwIfAborted();
      try {
        const answer = await this.post(path, { ticket: this.ticket, ...values });
        if (answer) return answer;
        wait = FIRST_WAIT;
      } catch (error) {
        if (this.signal.aborted || isFinal(error)) throw error;
        wait = Math.min(LONGEST_WAIT, wait * 2);
      }
      await pause(wait, this.signal);
    }
  }
}

const isFinal = ({ linkStatus }) => Boolean(linkStatus) && linkStatus !== 429 && linkStatus < 500;

// Ends early when it is aborted.
function pause(milliseconds, signal) {
  return new Promise(resolve => {
    const timer = setTimeout(resolve, milliseconds);
    const stop = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", stop, { once: true });
  });
}
