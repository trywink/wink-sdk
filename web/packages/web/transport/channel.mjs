// The sealed transport of a channel, with the verbs that src/transport.js describes.
import { canonicalOrigin, hex, parseReference } from "../sealed/index.mjs";
import { isLocalHost } from "../sealed/origin.mjs";
import { Connection } from "./connection.mjs";
import { answerAgain, hasSavedLink } from "./enrolment.mjs";
import { relayHost } from "./inbox.mjs";
import { exchange } from "./link.mjs";
import { outbox } from "./outbox.mjs";
import { isReachable } from "./relay.mjs";

const HOUR = 3_600_000;

const browserName = () => (/iPhone|iPad|Android|Macintosh|Windows|Linux/.exec(navigator.userAgent)?.[0] || "Browser") + " · Web";

export const referenceChannel = reference => hex(parseReference(reference).channel);

// The transport before there is a channel: only the address of Wink Cloud is known, and the channel comes with the code. Wink
// Cloud says which account it is of.
export function unlinkedTransport(origin) {
  if (!origin.startsWith("https://") || canonicalOrigin(origin) !== origin) throw Error("Invalid Wink Cloud origin");
  return {
    connect(receive) {
      receive({ pairing: "unpaired" });
    },
    refresh: async () => false,
    exchangeCode: (code, show, signal) => exchange(origin, code, browserName(), show, signal),
    testConnection: () => isReachable(origin),
  };
}

export const sealedTransport = config => createTransport(config, false);

// `development`: takes plain HTTP on a local network, which only the build for development does.
export function createTransport(config, development) {
  const options = { development };
  const origin = canonicalOrigin(config.relay, options);
  if (!/^[0-9a-f]{32}$/.test(config.channel)) throw new Error("channel id");
  const connection = new Connection({
    origin,
    channel: config.channel,
    label: config.label || browserName(),
    reference: isLocalHost(location.hostname) ? config.invitation : null,
    options,
  });
  return {
    ...connectionVerbs(connection),
    ...accountVerbs(connection),
    ...taskVerbs(connection),
    exchangeCode: (code, show, signal) => exchange(origin, code, connection.label, show, signal),
    pair: reference => pair(connection, reference),
  };
}

function connectionVerbs(connection) {
  const { ctx, input } = connection;
  let lastCheck = Date.now();
  return {
    // Whether this browser is linked is in its storage: until that is read, it is being checked, not unpaired.
    connect(receive, { local = false } = {}) {
      ctx.receive = receive;
      connection.reading = true;
      ctx.receive({ pairing: "pending", restoringLink: true });
      if (local && !connection.reference) return connection.restore().catch(error => connection.takeFailure(error));
      return connection.start();
    },
    idle() {
      if (connection.paired) connection.idle();
    },
    wake: () => connection.wake(),
    async refresh() {
      const isIdle = !connection.stopped && !connection.socket && !connection.reconnect;
      if (isIdle && (connection.reference || ctx.pin)) await connection.start();
      if (ctx.pin && Math.abs(Date.now() - lastCheck) >= HOUR) {
        lastCheck = Date.now();
        await input.retryFuture();
      }
      await connection.frames;
      return connection.ready && connection.paired;
    },
    async testConnection() {
      if (!connection.canSend || connection.stopped) return isReachable(connection.origin);
      const page = await connection.peek();
      return !connection.stopped && Array.isArray(page.envelopes);
    },
    stop: () => connection.stop(),
    // Another channel took this one's place. What says which key was this channel's stays: the relay binds a key to one channel for good.
    async forget() {
      connection.stop();
      await ctx.store.clear("host");
    },
  };
}

function accountVerbs(connection) {
  async function usage(path) {
    try {
      return await connection.request(path);
    } catch (error) {
      // A plan without a weekly quota still has aliases and an Inbox.
      if (error.status === 404 && error.code === "unknown") return {};
      throw error;
    }
  }

  async function snapshot() {
    if (!connection.ctx.pin || connection.stopped) return { reachable: await isReachable(connection.origin) };
    if (!connection.session) await connection.signIn(true);
    const result = await usage("/usage?include=state");
    if (result.host) connection.ctx.receive({ host: relayHost(result.host) });
    const aliases = result.aliases ?? (await connection.request("/aliases").catch(() => null));
    if (connection.resting && !connection.socket) {
      await connection.poll();
      if (connection.resting) {
        connection.ready = false;
        connection.ctx.receive({ resting: true });
      }
    } else {
      // A rejected version can be waiting to reconnect without a socket. Wake still respects the relay's retry deadline.
      await connection.wake(true);
    }
    return { reachable: true, usage: result, aliases };
  }
  return {
    snapshot() {
      connection.checking ??= snapshot().finally(() => {
        connection.checking = null;
      });
      return connection.checking;
    },
    usage: () => usage("/usage"),
    aliases: () => connection.request("/aliases"),
    async saveDeviceAlias(device, alias, revision) {
      if (!connection.paired || device !== connection.ctx.pin?.device) throw new Error("device changed");
      if (!connection.session) await connection.signIn();
      return connection.request("/aliases", "POST", { device, alias, revision });
    },
  };
}

function taskVerbs(connection) {
  const { store } = connection.ctx;
  const whenConnected =
    verb =>
    async (...args) => {
      if (connection.resting && connection.paired) await connection.start();
      if (!connection.canSend) return Promise.resolve("unreachable");
      return verb(...args);
    };
  const verbs = Object.entries(outbox(connection.ctx)).map(([name, verb]) => [name, whenConnected(verb)]);
  return {
    ...Object.fromEntries(verbs),
    release: id =>
      store.lock("send:" + id, async () => {
        for (const kind of ["send:", "edit:", "flags:"]) await store.del(kind + id);
      }),
  };
}

// Links this browser with the computer of an invitation. True when it is linked, or waits only for the computer.
async function pair(connection, reference) {
  const { ctx } = connection;
  await connection.opening;
  if (referenceChannel(reference) !== connection.channel) return false;
  // Already a device of this channel, or waiting for approval: the page had only lost its note of it.
  if (ctx.pin) {
    await answerAgain(connection, reference);
    if (connection.paired || connection.socket) return true;
  }
  connection.cancelWait();
  connection.reference = reference;
  connection.stopped = false;
  connection.refusal = undefined;
  await connection.start();
  if (!connection.stopped) {
    if (ctx.pin && connection.session) return true;
    // The network may drop once the invitation is good and kept. The same link goes on when the page loads again, and nothing can be sent
    // before that.
    if (await hasSavedLink(ctx)) {
      connection.say("pending");
      return true;
    }
  }
  // It has failed, and nothing goes on after saying so: an attempt left waiting would link this browser later.
  connection.cancelWait();
  connection.reference = null;
  // The person is told what was answered. Without an answer it was the network.
  if (connection.refusal) throw Object.assign(new Error("pairing refused"), connection.refusal);
  return false;
}
