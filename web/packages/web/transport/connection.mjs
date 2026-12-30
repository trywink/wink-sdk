// The connection of a channel with Wink Cloud: the session, the socket, and the attempts after a cut.
import { hex, sessionProof } from "../sealed/index.mjs";
import { forgetLink, linkedHost } from "./enrolment.mjs";
import { inbox, relayHost } from "./inbox.mjs";
import { bootstrap, validPolicy } from "./limits.mjs";
import { CLIENT, decodeBase64URL, isAccessRefusal, isRefusedForGood, pauseAfter, requestRelay } from "./relay.mjs";
import { channelStore } from "./store.mjs";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const MAX_PAGE = 64;
// A connection quiet for this long may have been lost during sleep.
const QUIET = MINUTE / 2;
// The codes with which Wink Cloud closes the socket.
const CLOSED_REVOKED = 4403;
const CLOSED_BEHIND = 4408;

const isToken = token => typeof token === "string" && /^[A-Za-z0-9._-]{1,1024}$/.test(token);
const isBlocked = saved =>
  saved?.until > Date.now() && (saved.until === Infinity || Number.isSafeInteger(saved.until)) && typeof saved.id === "string";

export class Connection {
  // `reference`: the invitation to link with, when there is one.
  constructor({ origin, channel, label, reference, options }) {
    this.origin = origin;
    this.channel = channel;
    this.label = label;
    this.reference = reference;
    this.options = options;
    this.base = origin + "/v2/channels/" + channel;
    this.ctx = {
      store: channelStore(this.base),
      origin,
      request: (...args) => this.request(...args),
      block: (code, retryAt) => this.block(code, retryAt),
      checkAccess: () => this.checkAccess(),
      winkTransfer: true,
      requestPresence: () => this.requestPresence(),
      receivedPresence: () => {
        this.presenceRequest = null;
      },
      policy: bootstrap,
    };
    this.input = inbox(this.ctx);
  }

  session = null;
  socket = null;
  // Whether this browser is a device of the channel, and whether what was waiting has been read.
  paired = false;
  ready = false;
  stopped = false;
  resting = false;
  blockedUntil = 0;
  nextRecheck = 0;
  accessRevision = null;
  strikes = { send: 0, refresh: 0 };
  checking = null;
  // Whether it is still being read from the storage if this browser is linked.
  reading = false;
  // Whether Wink Cloud takes no version as old as this one.
  outdated = false;
  // What Wink Cloud answered to a link that failed.
  refusal;
  // The attempt on its way, and the one that waits.
  opening = null;
  recovering = false;
  reconnect = null;
  notBefore = 0;
  attempts = 0;
  nextPoll = 0;
  // Whether the socket brought something: then a cut for being behind is not a failure.
  hasProgress = false;
  frames = Promise.resolve();
  // When the socket began to hand over what comes, and when it last brought anything.
  syncedAt = Infinity;
  heardAt = 0;
  deadline;
  // Only a delivery that needs the signed file capabilities can set this.
  presenceRequest = null;

  get canSend() {
    return this.paired && Boolean(this.session);
  }

  // What the overlay is told.

  // `trying`: cut, and the attempt that says whether it is lost has not ended.
  sayLink(reached, trying = false) {
    this.ctx.receive({ resting: this.resting && !reached, link: { reached, since: Date.now(), trying, outdated: this.outdated } });
  }

  say(state) {
    this.reading = false;
    // Reconnecting with the same pending token can replay the certificate.
    if (this.paired && state === "enrolled") return;
    this.paired = state === "enrolled";
    if (!this.paired) {
      this.ctx.receive({ pairing: ["revoked", "pending"].includes(state) ? state : "unpaired" });
      return;
    }
    const deviceID = hex(this.ctx.device.kid);
    // Remembers only which device can open the local drafts again after a cold start. It never authorizes a connection or a send.
    void Promise.resolve(this.ctx.store.put("lastLinkedDevice", deviceID)).catch(() => {});
    this.ctx.receive({ pairing: "paired", deviceID });
  }

  // Requests.

  // Use one lock across tabs for each operation. Starting the next second on the
  // answer also covers a slow upload overtaken by a text-only task.
  async request(path, method = "GET", body, auth = true) {
    const kind = path === "/envelopes" && method === "POST" ? "send" : path.startsWith("/usage") ? "refresh" : null;
    if (!kind) return this.exchange(path, method, body, auth);
    const key = "pace:" + kind;
    return this.ctx.store.lock(key, async () => {
      const remaining = (await this.ctx.store.get(key)) - Date.now();
      if (remaining > 0) {
        if (remaining > 1100) throw this.limited(Date.now() + remaining);
        await new Promise(resolve => setTimeout(resolve, remaining));
      }
      if (this.stopped || (this.resting && kind === "send")) throw new Error("inactive");
      let until = 0;
      try {
        const result = await this.exchange(path, method, body, auth);
        this.strikes[kind] = 0;
        if (kind === "send" && result.usage) this.ctx.receive({ usage: result.usage });
        return result;
      } catch (error) {
        if (error.status === 429 && error.code === "rate_limited") {
          until = Math.max(error.data.retryAt || 0, Date.now() + Math.ceil(pauseAfter(++this.strikes[kind])));
          error.data.retryAt = until;
        }
        throw error;
      } finally {
        await Promise.resolve(this.ctx.store.put(key, Math.max(until, Date.now() + 1000))).catch(() => {});
      }
    });
  }

  limited(retryAt, code = "rate_limited") {
    return Object.assign(new Error(code), { status: 429, code, data: { error: code, retryAt } });
  }

  checkAccess() {
    if (this.blockedUntil > Date.now()) throw this.limited(this.blockedUntil, "suspended");
  }

  async exchange(path, method, body, auth, recheck = false) {
    if (!(recheck && path === "/session" + CLIENT)) this.checkAccess();
    if (auth) await this.keepSession();
    if (auth && !this.session) throw new Error("no session");
    let response;
    try {
      response = await requestRelay(this.base + path, { method, body, token: auth ? this.session.token : null });
    } catch (error) {
      if (error.status) await this.takeRefusal(error, path, auth);
      throw error;
    }
    if (path.startsWith("/invitations/")) return new Uint8Array(await response.arrayBuffer());
    if (path === "/devices") return { pairedAt: Date.parse(response.headers.get("Date")) || null };
    return response.status === 204 ? {} : response.json();
  }

  async takeRefusal(error, path, auth) {
    if (isAccessRefusal(error)) await this.block(error.code, error.data?.retryAt);
    if (error.code === "revoked") await this.retire("revoked");
    if (path.startsWith("/session")) this.outdated = error.code === "outdated";
    if (auth && error.status === 401) {
      this.session = null;
      this.socket?.close();
    }
  }

  // The store is scoped to the relay and channel. Only the same device inherits a block on reload.
  async restoreBlock(device) {
    const saved = await this.ctx.store.get("blocked:" + device);
    if (isBlocked(saved)) this.applyBlock(saved);
  }

  applyBlock({ id, until }) {
    this.accessRevision = id;
    this.blockedUntil = until;
    this.session = null;
    this.idle();
    this.ctx.receive({ blockedUntil: until });
  }

  async block(code, retryAt) {
    if (code === "suspended") this.nextRecheck = Date.now() + 1000;
    const until = code === "inactive" ? Infinity : retryAt || Date.now() + MINUTE;
    const block = { id: crypto.randomUUID(), until };
    this.applyBlock(block);
    const { store, device } = this.ctx;
    if (device) await store.lock("access", async () => store.put("blocked:" + hex(device.kid), block)).catch(() => {});
  }

  async clearBlock(revision) {
    // A successful check must not erase a later suspension received by another tab.
    const { store, pin } = this.ctx;
    const key = "blocked:" + pin.device;
    try {
      await store.lock("access", async () => {
        const saved = await store.get(key);
        if (saved?.id === revision) await store.del(key);
        else if (isBlocked(saved)) this.applyBlock(saved);
      });
    } catch (error) {
      this.session = null;
      throw error;
    }
    if (revision !== this.accessRevision || this.stopped) throw new Error("session cancelled");
    this.blockedUntil = 0;
    this.ctx.receive({ blockedUntil: 0 });
  }

  // Asks only whether there is something waiting.
  async peek() {
    return this.request("/envelopes?after=" + (await this.input.cursor()) + "&limit=0");
  }

  // The session.

  // A connection outlives its session, so another one is asked for only once something needs it. If it cannot be had, the connection
  // begins again, and says why.
  async keepSession() {
    if (!(this.session?.expires <= Date.now())) return;
    try {
      await this.signIn();
    } catch {
      this.session = null;
      this.socket?.close();
    }
  }

  async signIn(explicit = false) {
    // A user may check whether access was restored. Nothing else can leave until the relay accepts the proof.
    const recheck = explicit && this.blockedUntil > Date.now();
    if (recheck) {
      if (this.nextRecheck > Date.now()) throw this.limited(this.blockedUntil, "suspended");
      this.nextRecheck = Date.now() + 1000;
    }
    const revision = this.accessRevision;
    for (let attempt = 0; attempt < 2; attempt++) {
      const { challenge } = await this.exchange("/session" + CLIENT, "GET", null, false, recheck);
      const { device, pin } = this.ctx;
      const proof = await sessionProof(device, pin.channel, this.origin, decodeBase64URL(challenge), this.options);
      try {
        if (revision !== this.accessRevision || this.stopped) throw new Error("session cancelled");
        const answer = await this.exchange("/session" + CLIENT, "POST", proof, false, recheck);
        if (revision !== this.accessRevision || this.stopped) throw new Error("session cancelled");
        if (answer.role !== "device" || !["pending", "enrolled"].includes(answer.state)) throw new Error("bad session");
        if (recheck && answer.state !== "enrolled") throw new Error("not enrolled");
        this.acceptToken(answer);
        if (this.blockedUntil) await this.clearBlock(revision);
        this.outdated = false;
        this.say(answer.state);
        return;
      } catch (error) {
        if (error.code === "unknown_key") await this.retire("unpaired");
        if (error.code !== "bad_challenge" || attempt) throw error;
      }
    }
  }

  acceptToken({ token, expires, policy }) {
    if (!isToken(token) || !Number.isSafeInteger(expires)) throw new Error("bad token");
    if (policy !== undefined && !validPolicy(policy)) throw new Error("bad session policy");
    const { ctx } = this;
    ctx.policy = Object.freeze(policy ?? bootstrap);
    ctx.maxFileBytes = Math.max(ctx.policy.video, ctx.policy.audio, ctx.policy.screenshot);
    ctx.receive({ policy: ctx.policy });
    this.session = { token, expires };
  }

  // What waits in Wink Cloud, without the socket.

  async poll() {
    let hasMore;
    do {
      const page = await this.request("/envelopes?after=" + (await this.input.cursor()));
      if (!Array.isArray(page.envelopes) || page.envelopes.length > MAX_PAGE) throw new Error("bad backlog");
      for (const { n, envelope } of page.envelopes) {
        await this.input.deliver(n, decodeBase64URL(envelope));
        await this.request("/acks", "POST", { upTo: n });
      }
      this.ctx.receive({ host: relayHost(page.host) });
      hasMore = page.more && page.envelopes.length > 0;
    } while (hasMore && !this.stopped);
    this.setReady();
    this.say("enrolled");
  }

  setReady() {
    this.ready = true;
    this.sayLink(true);
  }

  // The socket.

  connectSocket() {
    const address = this.base.replace(/^http/, "ws") + "/socket";
    const socket = new WebSocket(address, ["wink.v2", "wink.token." + this.session.token]);
    this.socket = socket;
    socket.binaryType = "arraybuffer";
    let wasOpened = false;
    this.hasProgress = false;
    this.syncedAt = Infinity;
    this.watchSync(socket, false);
    socket.onopen = () => {
      if (socket !== this.socket || socket.protocol !== "wink.v2") return socket.close();
      wasOpened = true;
      return this.greet(socket);
    };
    socket.onmessage = ({ data }) => {
      this.frames = this.frames.then(() => this.takeFrame(socket, data)).catch(() => this.dropSocket(socket));
    };
    socket.onclose = ({ code, reason }) => {
      if (socket === this.socket) return this.takeClose(code, wasOpened, reason);
    };
  }

  // No heartbeat. Only the opening and the gaps in the initial backlog have a deadline.
  watchSync(socket, opened = true) {
    clearTimeout(this.deadline);
    this.deadline = setTimeout(() => {
      if (socket !== this.socket || this.syncedAt !== Infinity) return;
      this.takeClose(0, opened);
      socket.close();
    }, MINUTE / 4);
  }

  async greet(socket) {
    try {
      const after = await this.input.cursor();
      if (socket !== this.socket) return;
      socket.send(JSON.stringify({ t: "hello", after }));
      this.watchSync(socket);
    } catch {
      socket.close();
    }
  }

  // The host may be parked. Request its signed capabilities once on a synced connection.
  requestPresence() {
    if (this.stopped || this.resting || !this.paired || this.presenceRequest === "sent") return;
    this.presenceRequest = "waiting";
    const socket = this.socket;
    if (!socket || this.syncedAt === Infinity) return;
    this.presenceRequest = "sent";
    try {
      socket.send('{"t":"presence"}');
    } catch {
      this.dropSocket(socket);
    }
  }

  // A page returning with unfinished work may have outlived its network. Resume from the saved cursor once, without probing.
  wake(explicit = false) {
    if (this.resting || this.stopped) return;
    if (this.reconnect && Date.now() >= this.notBefore) return this.startNow();
    if (!this.socket || (!explicit && Date.now() - Math.max(this.syncedAt, this.heardAt) < QUIET)) return;
    const waiting = this.presenceRequest;
    this.idle();
    if (waiting) this.presenceRequest = "waiting";
    return this.start();
  }

  async takeFrame(socket, data) {
    if (socket !== this.socket) return;
    this.heardAt = Date.now();
    if (typeof data !== "string") {
      const number = Number(new DataView(data).getBigUint64(0));
      await this.input.deliver(number, new Uint8Array(data, 8));
      if (socket !== this.socket) return;
      socket.send(JSON.stringify({ t: "ack", upTo: number }));
      if (this.syncedAt === Infinity) this.watchSync(socket);
      this.attempts = 0;
      this.hasProgress = true;
      return;
    }
    const message = JSON.parse(data);
    switch (message.t) {
      case "refused":
        if (message.error === "suspended" || message.error === "inactive") await this.block(message.error, message.retryAt);
        break;
      case "host":
        this.ctx.receive({ host: relayHost(message) });
        break;
      case "enrolled":
        this.say("enrolled");
        break;
      case "synced":
        clearTimeout(this.deadline);
        this.syncedAt = Date.now();
        this.setReady();
        if (this.presenceRequest) this.requestPresence();
        break;
      // Asked only when Wink Cloud has something to hand over.
      case "ping":
        socket.send('{"t":"pong"}');
        break;
    }
  }

  // What a frame brought could not be kept.
  dropSocket(socket) {
    if (socket !== this.socket) return;
    this.socket = null;
    socket.close();
    this.stopWatching();
    this.sayLink(false);
    this.startLater();
  }

  stopWatching() {
    clearTimeout(this.deadline);
    this.ready = false;
    if (this.stopped || this.resting) this.presenceRequest = null;
    else if (this.presenceRequest) this.presenceRequest = "waiting";
  }

  async takeClose(code, wasOpened, reason) {
    this.socket = null;
    this.stopWatching();
    if (code === 1008) {
      if (reason === "no access") return this.block("inactive");
      const until = Number(/^suspended ([1-9]\d{12})$/.exec(reason)?.[1]);
      if (until > Date.now()) return this.block("suspended", until);
    }
    // One that went on for a while is no failure after another.
    if (Date.now() - this.syncedAt >= QUIET) this.attempts = 0;
    const isTrying = wasOpened ? this.attempts === 0 : Boolean(this.session);
    this.sayLink(false, code !== CLOSED_REVOKED && isTrying);
    if (code === CLOSED_REVOKED) return this.retire("revoked");
    if (code === CLOSED_BEHIND && this.hasProgress) return this.start();
    if (!wasOpened && this.session) await this.recover();
    this.recovering = false;
    this.startLater();
  }

  // A network that lets no socket open may still take requests.
  async recover() {
    this.recovering = true;
    try {
      const { host, more } = await this.peek();
      this.ctx.receive({ host: relayHost(host) });
      if (more && Date.now() >= this.nextPoll) {
        this.nextPoll = Date.now() + MINUTE / 2;
        await this.poll();
      } else {
        this.setReady();
        this.say("enrolled");
      }
    } catch (error) {
      this.sayLink(false);
      if (error.code !== "not_enrolled" || this.session?.checkedPending) return;
      this.session = null;
      try {
        await this.signIn();
        this.session.checkedPending = true;
      } catch {
        // It is tried again with the next attempt.
      }
    }
  }

  // The attempts.

  start() {
    if (this.blockedUntil > Date.now()) return;
    this.resting = false;
    if (this.opening || this.recovering || this.stopped || this.socket) return this.opening;
    this.opening = this.open()
      .catch(error => this.takeFailure(error))
      .finally(() => {
        this.opening = null;
      });
    return this.opening;
  }

  async restore() {
    const { ctx, input } = this;
    ctx.pin = await linkedHost(this);
    if (!ctx.pin) {
      this.say("unpaired");
      return;
    }
    const enrolled = (await ctx.store.get("lastLinkedDevice")) === ctx.pin.device || (await input.cursor()) > 0;
    if (!enrolled) return this.start();
    this.reference = null;
    this.resting = true;
    this.say("enrolled");
    this.ctx.receive({ resting: true });
    await input.restore();
    await input.retryFuture();
  }

  async open() {
    const { ctx, input } = this;
    ctx.pin ??= await linkedHost(this);
    if (!ctx.pin) {
      if (this.reading) this.say("unpaired");
      return;
    }
    this.reference = null;
    if (!this.session && !this.paired) {
      const restoringLink = (await ctx.store.get("lastLinkedDevice")) === ctx.pin.device || (await input.cursor()) > 0;
      ctx.receive({ pairing: "pending", restoringLink });
    }
    await input.restore();
    await input.retryFuture();
    if (!this.session || this.session.expires <= Date.now()) await this.signIn();
    if (!this.stopped && !this.resting) this.connectSocket();
  }

  takeFailure(error) {
    const isLinked = Boolean(this.ctx.pin);
    if (this.reading && !isLinked) this.say("unpaired");
    this.sayLink(false);
    if (!isLinked && error.status) this.refusal = { status: error.status, code: error.code };
    if (!isLinked && isRefusedForGood(error)) {
      this.reference = null;
      this.ctx.receive({ pairing: "unpaired", pairingError: error.code });
      return;
    }
    this.startLater(error.data?.retryAt);
  }

  startLater(retryAt = 0) {
    if (this.stopped || this.resting || this.reconnect) return;
    this.notBefore = retryAt;
    // Only another version gets in: asked again now and then, in case the least one is lowered.
    const pause = this.outdated ? HOUR : pauseAfter(this.attempts++);
    this.reconnect = setTimeout(() => this.startNow(), Math.max(pause, retryAt - Date.now()));
  }

  startNow() {
    this.cancelWait();
    return this.start();
  }

  cancelWait() {
    clearTimeout(this.reconnect);
    this.reconnect = null;
  }

  // The end.

  idle() {
    if (this.resting || this.stopped) return;
    this.resting = true;
    this.cancelWait();
    this.stopWatching();
    const socket = this.socket;
    this.socket = null;
    socket?.close();
    this.ctx.receive({ resting: true });
  }

  stop() {
    this.stopped = true;
    this.cancelWait();
    this.stopWatching();
    this.socket?.close();
    this.socket = null;
    this.session = null;
  }

  async retire(state) {
    this.stop();
    this.say(state);
    const { ctx } = this;
    ctx.receive({ presence: null, link: { reached: false } });
    this.reference = null;
    const old = ctx.pin;
    ctx.pin = null;
    ctx.device = null;
    await forgetLink(ctx, old);
  }
}
