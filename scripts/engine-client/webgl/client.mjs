import { accept, canRewrite, task, entry, panel } from "./events.mjs";
import { viewer } from "./preview.mjs";
import { isMP4 } from "../../../web/packages/web/transport/mp4-duration.mjs";

function validate(text, policy = { textCharacters: 280, textBytes: 5000 }) {
  if (new TextEncoder().encode(text).length > policy.textBytes) throw Error();
  let left = policy.textCharacters;
  for (const _ of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)) if (--left < 0) throw Error();
}

function matchesAttachments({ manifest, files }) {
  const expected = manifest.attachments ?? [];
  return Array.isArray(files) && files.length === expected.length && expected.every((item, index) => {
    const [name, blob] = files[index] ?? [];
    return name === item.name && blob?.size === item.size && blob?.type === item.contentType;
  });
}

function file(bytes, kind) {
  const prefix = String.fromCharCode(...bytes.slice(0, 8));
  const webm = prefix.startsWith("\x1aE\xdf\xa3");
  if (kind === 0 ? !prefix.startsWith("\x89PNG\r\n\x1a\n") : !webm && !isMP4(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength))) throw Error();
  const ext = kind === 0 ? "png" : webm ? "webm" : kind === 1 ? "m4a" : "mp4";
  const type = kind === 0 ? "image/png" : (kind === 1 ? "audio/" : "video/") + (webm ? "webm" : "mp4");
  return [["capture", "voice", "recording"][kind] + "." + ext, new Blob([bytes], { type })];
}
const empty = () => ({ rows: [], entries: [] });
const iso = () => new Date().toISOString().replace(/\.\d+Z$/, "Z");

export function client({ sealedTransport, referenceChannel, unlinkedTransport, channelStore, newID, setClockOffset, outcomeOf, media }) {
  let current;
  const locks = new Map();
  function session(directory, origin) {
    const events = [];
    const store = channelStore(JSON.stringify(["unity", origin, directory]));
    const s = {
      events,
      origin,
      store,
      live: true,
      enabled: true,
      metadata: {},
      saved: Promise.resolve(),
      savingPath: Promise.resolve(),
      operations: Promise.resolve(),
    };
    function emit(type, state = "", id = "", text = "", extra = {}) {
      if (s.live) events.push({ type, state, id: String(id), text: String(text), ...extra });
    }
    function run(code, action) {
      s.operations = s.operations
        .then(async () => {
          if (s.live) await action();
        })
        .catch(() => emit("error", code));
      return 1;
    }
    function emitTask(row, sending = false) {
      task(emit, row, sending, s.data?.entries);
    }
    function find(id) {
      return s.data?.rows.find(r => r.manifest.id === id);
    }
    const view = viewer(
      media,
      emit,
      (id, kind) => find(id)?.files.find(([, b]) => b.type.startsWith(["image/", "audio/", "video/"][kind]))?.[1],
    );
    function save(newRow, edit) {
      if (!s.live) throw Error();
      // A receipt can arrive during an enqueue. Snapshot only after the previous
      // write settles and expose the outgoing row only after its own commit.
      const next = s.saved.then(async () => {
        const copy = structuredClone(s.data);
        const cancel = newRow?.manifest.kind === "cancellation" ? newRow.manifest.refersTo : null;
        if (cancel) copy.rows.find(row => row.manifest.id === cancel).cancelled = true;
        if (edit) copy.rows.find(row => row.manifest.id === edit.id).manifest.text = edit.text;
        if (newRow) copy.rows.push(newRow);
        await store.put("journal", copy);
        if (edit) find(edit.id).manifest.text = edit.text;
        if (cancel) find(cancel).cancelled = true;
        if (newRow) s.data.rows.push(newRow);
      });
      s.saved = next.catch(() => {});
      return next;
    }
    // Separate from the journal and its acknowledgements. Never persist an agent name.
    function keepPath(path) {
      s.savingPath = s.savingPath.then(() => {
        if (!path) return store.del("lastPath");
        const { channel, device, light, checked } = path;
        return store.put("lastPath", { channel, device, light, checked });
      }).catch(() => {});
    }
    function receive(t, said) {
      if (!s.live || t !== s.transport) return false;
      const previous = s.facts.lastPath;
      panel(emit, s.facts, said);
      const path = s.facts.lastPath;
      if (said.pairing === "revoked" || said.pairing === "unpaired" || previous?.light !== path?.light ||
          previous?.checked !== path?.checked) keepPath(path);
      if (said.policy) s.policy = said.policy;
      if (said.pairing === "revoked") {
        clearTimeout(s.echoTimer);
        s.facts.testing = null;
        media.voice_cancel();
        media.video_cancel();
        s.view.discard();
      }
      if (said.pairing === "paired" || said.link?.reached || said.blockedUntil === 0) schedule(0);
      if (!said.receipts?.length && !said.entries?.length) return true;
      accept(s.data, said);
      return save().then(
        () => {
          if (!s.live || t !== s.transport) return false;
          for (const receipt of said.receipts || []) {
            const row = find(receipt.id);
            if (row) emitTask(row);
            if (row?.echo) {
              if (s.facts.testing !== row.manifest.id) continue;
              if (receipt.state === "done" && receipt.reply === "Echo " + row.manifest.text) finishEcho("confirmed");
              else if (["failed", "done"].includes(receipt.state)) finishEcho("failed");
              else emit("echo", "received");
            }
          }
          for (const e of said.entries || []) {
            const row = find(e.about || e.thread);
            if (["task", "message"].includes(e.kind)) {
              if (row) emitTask(row);
            } else if (!row?.echo) entry(emit, e);
          }
          return true;
        },
        () => {
          emit("error", "storage");
          return false;
        },
      );
    }
    function finishEcho(state) {
      clearTimeout(s.echoTimer);
      s.facts.testing = null;
      emit("echo", state, state === "confirmed" ? iso() : "");
      if (s.facts.echo) emit("echo", "available");
    }
    function transport(id) {
      return id ? sealedTransport({ relay: origin, channel: id, label: "Unity" }) : unlinkedTransport(origin);
    }
    async function start() {
      const [journal, path] = await Promise.all([store.get("journal"), store.get("lastPath").catch(() => null)]);
      if (!s.live) return;
      s.data = journal || empty();
      s.facts = { id: s.data.channel };
      if (path && path.channel === s.data.channel && typeof path.device === "string" &&
          ["orange", "waitingForStatus", "yellow", "echo", "green"].includes(path.light) &&
          typeof path.checked === "string" && (!path.checked || Number.isFinite(Date.parse(path.checked)))) {
        const { channel, device, light, checked } = path;
        s.facts.lastPath = { channel, device, light, checked };
      }
      const t = (s.transport = transport(s.data.channel));
      for (const row of s.data.rows) emitTask(row);
      for (const e of s.data.entries) if (!find(e.about || e.thread)?.echo) entry(emit, e);
      await t.connect(said => receive(t, said), { local: !s.enabled });
      if (!s.live) t.stop?.();
    }
    function pair(code) {
      if (!/^\d{6}$/.test(code) || !["unpaired", "revoked"].includes(s.facts?.status) || s.pairing) return 0;
      const abort = (s.pairing = new AbortController());
      const timeout = setTimeout(() => abort.abort(), 180000);
      abort.signal.addEventListener("abort", () => clearTimeout(timeout), { once: true });
      const replacing = s.facts.status === "revoked";
      return run("pair", async () => {
        let candidate;
        try {
          const ref = await s.transport.exchangeCode(
            code,
            number =>
              new Promise((resolve, reject) => {
                const id = crypto.randomUUID();
                s.comparison = { id, resolve, reject };
                emit(replacing ? "replace" : "confirm", "", id, number);
              }),
            abort.signal,
          );
          abort.signal.throwIfAborted();
          const channel = referenceChannel(ref);
          candidate = transport(channel);
          const pending = [];
          s.candidate = candidate;
          const via = candidate;
          await candidate.connect(
            said => {
              if (!s.live) return false;
              if (s.transport === via) return receive(via, said);
              // Never advance the relay cursor on a provisional channel. It will
              // replay these documents once the durable binding is in place.
              if (said.receipts?.length || said.entries?.length) return false;
              pending.push(said);
              return true;
            },
            { local: true },
          );
          if (!s.live || !(await candidate.pair(ref)) || !s.live) throw Error();
          abort.signal.throwIfAborted();
          const data = { ...empty(), channel };
          await s.saved;
          if (!s.live) return;
          const adopt = store.put("journal", data);
          s.saved = adopt.catch(() => {});
          await adopt;
          if (!s.live) return;
          const previous = s.transport;
          previous.stop?.();
          view.discard();
          events.length = 0;
          emit("reset", "channel");
          s.transport = candidate;
          candidate = null;
          s.data = data;
          s.facts = { id: channel };
          keepPath(null);
          for (const said of pending) await receive(via, said);
        } finally {
          candidate?.stop();
          s.candidate = null;
          clearTimeout(timeout);
          s.comparison = s.pairing = null;
        }
      });
    }
    function confirm(id, approved) {
      if (!s.comparison || s.comparison.id !== id) return 0;
      if (approved) s.comparison.resolve();
      else s.pairing.abort();
      s.comparison = null;
      return 1;
    }
    function schedule(delay) {
      clearTimeout(s.timer);
      if (s.enabled && s.live) s.timer = setTimeout(() => run("send", flush), delay);
    }
    let unsavedAcceptance;
    s.saveOnClose = () => {
      if (unsavedAcceptance && s.data.rows.includes(unsavedAcceptance)) save();
    };
    async function flush() {
      if (!s.enabled || s.facts?.status !== "paired" || s.facts.blocked) return;
      if (unsavedAcceptance && s.data.rows.includes(unsavedAcceptance)) {
        await save();
        emitTask(unsavedAcceptance);
      }
      unsavedAcceptance = null;
      for (const row of s.data.rows.slice()) {
        if (!s.live || !s.enabled || s.facts.status !== "paired" || s.facts.blocked) return;
        if (!row.pending || row.retryAt > Date.now()) continue;
        if (!matchesAttachments(row)) {
          row.pending = false;
          row.failure = "attachments";
          row.notice = "";
          await save();
          emitTask(row);
          continue;
        }
        const attempted = row.attempted;
        row.attempted = true;
        await save();
        if (!s.live || !row.pending || s.facts.status !== "paired") continue;
        if (!s.enabled || s.facts.blocked) {
          if (!attempted) {
            row.attempted = false;
            await save();
          }
          return;
        }
        emitTask(row, true);
        const result = outcomeOf(await s.transport.send(row.manifest, row.files, row.before).catch(() => "unreachable"));
        if (!s.live) return;
        if (row.receipt || result.is === "accepted" || result.is === "taken") {
          row.pending = false;
          row.notice = "";
          row.sent = result.went;
        } else if (result.is === "newID" && (row.renewals || 0) < 3) {
          if (Number.isFinite(result.clockOffset)) setClockOffset(result.clockOffset);
          row.renewals = (row.renewals || 0) + 1;
          row.before = row.manifest.id;
          row.manifest.id = newID();
          row.attempted = false;
          emit("task", "removed", row.before);
        } else if (result.is === "unreachable" || result.retryAt || result.reason === "tooManyOpen") {
          row.retryAt = result.retryAt || Date.now() + 5000;
          row.notice = result.retryAt ? "limit" : result.reason === "tooManyOpen" ? "waiting" : "retrying";
          row.cap = result.cap;
        } else {
          row.pending = false;
          row.failure = result.reason || result.is;
          row.notice = result.is === "gone" ? "expired" :
            result.reason === "tooLarge" && result.code === "media_too_long" ? result.code : "";
        }
        // Once accepted, retry only the journal write.
        for (let attempt = 0; ; attempt++) {
          try {
            await save();
            unsavedAcceptance = null;
            break;
          } catch (error) {
            if (result.is !== "accepted" || !s.live) throw error;
            unsavedAcceptance = row;
            if (attempt >= 2) throw error;
            await new Promise(resolve => setTimeout(resolve, 50 * (attempt + 1)));
          }
        }
        emitTask(row);
      }
      if (s.data.rows.some(row => row.pending)) schedule(5000);
    }
    async function queue(text, files, extra, action, metadata, echo = false) {
      if (!s.live || s.facts.status !== "paired" || s.facts.blocked || (!text.trim() && !files.length)) throw Error();
      validate(text, s.policy);
      const id = newID();
      if (find(id)) throw Error();
      const manifest = {
        protocol: "wink/1",
        id,
        createdAt: iso(),
        text,
        app: { bundleId: "web:" + location.host, name: "Unity", version: "WebGL" },
        device: { model: "Unity", system: "WebGL", locale: navigator.language },
        ...extra,
      };
      if (Object.keys(metadata).length && !echo) manifest.metadata = metadata;
      if (files.length) manifest.attachments = files.map(([name, b]) => ({ name, size: b.size, contentType: b.type }));
      const row = { manifest, files, pending: true, echo };
      await save(row);
      if (echo) {
        s.facts.testing = id;
        s.echoTimer = setTimeout(() => finishEcho("timeout"), 45000);
        emit("echo", "queued");
      } else emit("queued", action, id);
      emitTask(row);
      schedule(0);
    }
    function send(text, bytes, kind, voice, target, question, option = -1) {
      const metadata = s.metadata;
      if (s.facts?.status !== "paired" || s.facts.blocked || s.pairing) return 0;
      const action = target ? "reply" : "";
      return run(action || "send", async () => {
        const files = bytes?.length ? [file(bytes, kind)] : [];
        if (voice?.length) files.push(file(voice, 1));
        const extra = {};
        if (target) {
          const row = find(target);
          if (!row || row.manifest.thread || row.manifest.kind === "cancellation" || row.echo || row.failure || row.pending) throw Error();
          if (row.receipt?.state === "failed" && row.receipt.code !== "cancelled") throw Error();
          extra.kind = "message";
          extra.thread = target;
          if (question) {
            const q = s.data.entries.find(e => e.thread === target && e.id === question && e.kind === "question");
            if (!q || s.data.rows.some(r => r.manifest.answers === question)) throw Error();
            if (row.receipt?.state === "failed") {
              const latest = s.data.rows.filter(r => r.manifest.thread === target && r.manifest.kind === "message")
                .sort((a, b) => a.manifest.id < b.manifest.id ? 1 : a.manifest.id === b.manifest.id ? 0 : -1)[0];
              if (!latest || latest.failure || ["failed", "done"].includes(latest.receipt?.state) ||
                  (q.about ? q.about !== latest.manifest.id : latest.manifest.id >= question)) throw Error();
            }
            extra.answers = question;
            if (option >= 0) {
              if (q.multiple || q.options?.[option] !== text) throw Error();
              extra.option = option;
            }
          }
        }
        await queue(text, files, extra, action, metadata);
      });
    }
    function action(name, id, text, question, option) {
      if (name === "reply") return send(text, null, 0, null, id, question, option);
      const metadata = s.metadata;
      return run(name, async () => {
        const row = find(id);
        if (!row || row.echo || s.facts.status !== "paired" || s.facts.blocked) throw Error();
        const m = row.manifest;
        if (name === "retry") {
          if ((!row.failure && row.receipt?.state !== "failed") || row.receipt?.code === "cancelled") throw Error();
          if (row.notice === "media_too_long") throw Error();
          if (row.notice === "expired" || row.failure === "uncertain" || s.data.rows.some(r => r.manifest.retryOf === id)) throw Error();
          if (m.thread && (!find(m.thread) || find(m.thread).pending || row.receipt?.state !== "failed")) throw Error();
          if (!matchesAttachments(row)) throw Error();
          const extra = { retryOf: id };
          for (const key of ["kind", "refersTo", "thread", "answers", "option", "inReplyTo"]) if (m[key] != null) extra[key] = m[key];
          return queue(m.text, row.files, extra, name, metadata);
        }
        if (row.failure || ["done", "failed"].includes(row.receipt?.state)) throw Error();
        let edit;
        let actionQueued = false;
        if (name === "rewrite" && canRewrite(row) && text.trim()) {
          validate(text, s.policy);
          if (row.receipt) {
            await queue(text, [], { kind: "correction", refersTo: id }, "rewrite", metadata);
            actionQueued = true;
          } else if (row.pending && row.attempted) throw Error();
          else if (!row.pending) {
            const result = outcomeOf(await s.transport.edit({ ...(row.sent || m), text }, row.files));
            if (result.is === "taken") {
              await queue(text, [], { kind: "correction", refersTo: id }, "rewrite", metadata);
              actionQueued = true;
            } else if (result.is === "accepted") {
              row.sent = result.went;
              m.text = text;
            } else throw Error();
          } else edit = { id, text };
        } else if (name === "cancel" && !row.cancelled && m.kind !== "cancellation") {
          const result = row.receipt || row.outside ? { is: "taken" } :
            row.attempted ? outcomeOf(await s.transport.withdraw(id)) : { is: "accepted" };
          if (["done", "failed"].includes(row.receipt?.state)) throw Error();
          if (result.is === "taken") {
            const summary = [...m.text.trim()].slice(0, 80).join("") || "Cancel";
            await queue(summary, [], { kind: "cancellation", refersTo: id }, "cancel", metadata);
            actionQueued = true;
          } else if (result.is === "accepted") {
            s.data.rows.splice(s.data.rows.indexOf(row), 1);
            emit("task", "removed", id);
          } else throw Error();
        } else throw Error();
        if (!actionQueued) await save(null, edit);
        if (find(id)) emitTask(row);
        emit("action", name, id);
      });
    }
    Object.assign(s, { emit, run, view, start, pair, confirm, send, action, queue, schedule, receive });
    return s;
  }
  return {
    open(directory, origin) {
      if ((current && !current.openFailed) || !directory || new URL(origin).origin !== origin || !origin.startsWith("https://") || !navigator.locks) return 0;
      const s = (current = session(directory, origin));
      const key = "wink:unity:" + JSON.stringify([directory, origin]);
      // Wait for this client's last close, even if its writes are still pending.
      const request = (locks.get(key) ?? Promise.resolve())
        .then(() => {
          if (!s.live) return;
          return navigator.locks.request(key, { ifAvailable: true }, async lock => {
            if (!lock) throw Error();
            if (!s.live) return;
            const released = new Promise(resolve => (s.release = resolve));
            s.run("open", s.start);
            await released;
            await Promise.all([s.saved, s.savingPath]);
          });
        })
        .catch(() => {
          s.openFailed = true;
          s.emit("error", "open");
        })
        .finally(() => {
          if (locks.get(key) === request) locks.delete(key);
        });
      locks.set(key, request);
      return 1;
    },
    close() {
      if (!current) return 0;
      const s = current;
      current = null;
      s.saveOnClose();
      s.live = false;
      clearTimeout(s.echoTimer);
      clearTimeout(s.timer);
      s.pairing?.abort();
      s.transport?.stop?.();
      s.candidate?.stop();
      media.voice_cancel();
      media.video_cancel();
      s.view.discard();
      s.release?.();
      return 1;
    },
    poll() {
      return current?.events.shift() ?? null;
    },
    pair(code) {
      return current?.pair(code) ?? 0;
    },
    confirm(id, approved) {
      return current?.confirm(id, approved) ?? 0;
    },
    active(active) {
      if (!current) return 0;
      const s = current;
      s.enabled = !!active;
      if (active) {
        if (s.facts?.resting) s.run("refresh", () => s.transport.refresh());
        else s.transport?.wake?.();
        s.schedule(0);
      } else {
        s.transport?.idle?.();
        media.voice_cancel();
        media.video_cancel();
        s.view.discard();
      }
      return 1;
    },
    screen(defaults, screen) {
      if (!current) return 0;
      try {
        current.metadata = { ...JSON.parse(defaults), ...JSON.parse(screen) };
        return 1;
      } catch {
        return 0;
      }
    },
    refresh() {
      const s = current;
      return (
        s?.run("refresh", async () => {
          const t = s.transport;
          await t.refresh();
          if (!s.live) return;
          if (t.snapshot && s.facts.status === "paired") {
            const snapshot = await t.snapshot();
            s.receive(t, { usage: snapshot.usage, aliases: snapshot.aliases });
          }
          s.schedule(0);
          s.emit("refreshed", s.facts.status);
        }) ?? 0
      );
    },
    alias(name, revision) {
      const s = current;
      return (
        s?.run("alias", async () => {
          const t = s.transport;
          await t.saveDeviceAlias(s.facts.device, name, revision);
          s.receive(t, { aliases: await t.aliases() });
          s.emit("action", "alias");
        }) ?? 0
      );
    },
    echo() {
      const s = current;
      if (!s?.facts?.echo || s.facts.testing || s.facts.blocked) return 0;
      return s.run("echo", () => s.queue("Wink test " + crypto.randomUUID(), [], {}, "", {}, true));
    },
    send(text, bytes) {
      return current?.send(text, bytes, 0) ?? 0;
    },
    media(text, bytes, kind) {
      return current?.send(text, bytes, kind) ?? 0;
    },
    capture_voice(text, bytes, kind, audio) {
      if (!bytes?.length || !audio?.length || (kind !== 0 && kind !== 2)) return 0;
      return current?.send(text, bytes, kind, audio) ?? 0;
    },
    reply_media(target, text, question, bytes, kind) {
      return current?.send(text, bytes, kind, null, target, question) ?? 0;
    },
    reply_capture_voice(target, text, question, bytes, kind, audio) {
      if (!target || !bytes?.length || !audio?.length || (kind !== 0 && kind !== 2)) return 0;
      return current?.send(text, bytes, kind, audio, target, question) ?? 0;
    },
    action(...args) {
      return current?.action(...args) ?? 0;
    },
    preview(...args) {
      return current?.view.preview(...args) ?? 0;
    },
    previewClosed() {
      current?.view.previewClosed();
    },
    preview_close() {
      return current?.view.preview_close() ?? 0;
    },
    image() {
      return current?.view.image() ?? null;
    },
    thumbnail(...args) {
      return current?.view.thumbnail(...args) ?? 0;
    },
    thumbnail_read() {
      return current?.view.thumbnail_read() ?? null;
    },
  };
}
