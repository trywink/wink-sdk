const date = value => (value && Number.isFinite(new Date(value).getTime()) ? new Date(value).toISOString() : "");
const ranks = { received: 1, working: 2, done: 3, failed: 3 };

export function accept(data, said) {
  for (const e of said.entries || []) {
    if (!["task", "message"].includes(e.kind) || !e.about || data.rows.some(r => r.manifest.id === e.about)) continue;
    const manifest = { id: e.about, kind: e.kind === "task" ? "instruction" : "message", text: e.text || "" };
    if (e.kind === "message") manifest.thread = e.thread;
    data.rows.push({ manifest, files: [], outside: true, receipt: { state: "received", at: e.at } });
  }
  for (const receipt of said.receipts || []) {
    const row = data.rows.find(r => r.manifest.id === receipt.id);
    if (!row || !ranks[receipt.state]) continue;
    const old = row.receipt;
    if (old && (ranks[old.state] > ranks[receipt.state] || (ranks[old.state] === ranks[receipt.state] && old.at > receipt.at))) continue;
    row.receipt = receipt;
    row.pending = false;
    if (ranks[receipt.state] === 3) row.failure = "";
  }
  for (const entry of said.entries || []) {
    if (!["task", "message"].includes(entry.kind) && !data.entries.some(e => e.id === entry.id)) data.entries.push(entry);
  }
}

export function canRewrite(row) {
  const { manifest: m, receipt } = row;
  return !row.failure && !row.cancelled && !m.answers && m.kind !== "cancellation" &&
    (!receipt || (ranks[receipt.state] < 3 && !m.thread));
}

// Match native display hints without changing the saved answer or its explicit option.
function highlights(m, entries) {
  if (m.option != null || !m.answers || !m.thread) return "";
  const question = entries.find(e => e.id === m.answers && e.kind === "question" && e.thread === m.thread);
  if (!question?.options?.length) return "";
  const words = new Set((m.text || "").split(", "));
  return question.options.slice(0, 8).flatMap((word, i) => words.has(word) ? [i] : []).join(",");
}

export function task(emit, row, sending = false, entries = []) {
  const { manifest: m, receipt: r, files } = row;
  const state = ranks[r?.state] === 3 ? r.state : row.failure ? "failed" : r ? "received" : "pending";
  if (row.echo) return;
  const media = files.map(([, blob]) => blob.type.split("/")[0]);
  const deliveryActivity = state !== "pending" ? "" : sending ? "sending" : row.attempted && !row.pending ? "awaitingHost" : "";
  emit("task", state === "failed" && r?.code === "cancelled" ? "cancelled" : state, m.id, m.text, {
    thread: m.thread || m.id,
    kind: m.kind || "instruction",
    selected: String(m.option ?? ""),
    matched: highlights(m, entries),
    answers: m.answers || "",
    refersTo: m.refersTo || "",
    media: media[0] || "",
    voice: String(media.includes("audio")),
    attempted: String(!!row.attempted),
    finishedAt: date(ranks[r?.state] === 3 ? r.at : null),
    deliveryActivity,
    editable: String(canRewrite(row)),
    cancelable: String(m.kind !== "cancellation" && ["pending", "received"].includes(state) && !row.cancelled),
    notice: row.notice || "",
    cap: row.cap || "",
    retryAt: date(row.retryAt),
  });
  const note = r?.reply || r?.step || r?.reason;
  if (typeof note === "string" && note) emit("reply", state === "done" ? "done" : "progress", m.id, note);
}

export function entry(emit, e) {
  const options = e.options || [];
  emit("entry", e.kind, e.id, e.text || "", {
    thread: e.thread,
    about: e.about || "",
    at: e.at,
    header: e.header || "",
    multiple: String(!!e.multiple),
    optionCount: String(options.length),
    ...Object.fromEntries(options.map((text, i) => ["option" + i, text])),
  });
}

export function panel(emit, f, said) {
  if (said.pairing) {
    f.status = said.pairing;
    if (f.status !== "paired" || (f.device && f.device !== said.deviceID)) {
      f.attendance = f.link = f.connected = f.since = null;
      f.echo = false;
    }
    f.device = said.deviceID;
    if (f.status === "unpaired" || f.status === "revoked" ||
        (f.status === "paired" && (f.lastPath?.device !== f.device || f.lastPath?.channel !== f.id))) {
      f.lastPath = null;
    }
    emit("status", f.status);
    if (f.device) {
      emit("identifier", "channel", "", f.id);
      emit("identifier", "device", "", f.device);
    }
  }
  if ("blockedUntil" in said) {
    f.blocked = !!said.blockedUntil;
    emit("status", f.blocked ? "blocked" : f.status, "", date(said.blockedUntil));
  }
  if (said.policy) emit("policy", "text", "", said.policy.textCharacters + "/" + said.policy.textBytes);
  if (said.aliases?.channel === f.id && said.aliases?.devices?.length === 1 && said.aliases.devices[0].id === f.device)
    for (const kind of ["account", "device"]) {
      const value = kind === "account" ? said.aliases.account : said.aliases.devices?.find(d => d.id === f.device);
      if (value) emit("alias", kind, String(value.revision), value.alias || "");
    }
  if ("usage" in said) {
    const u = said.usage;
    if (u?.resetAt > Date.now() && u.limit > 0 && u.mediaLimit > 0) {
      emit("usage", "messages", date(u.resetAt), u.messages + "/" + u.limit);
      emit("usage", "media", date(u.resetAt), u.media + "/" + u.mediaLimit);
    } else emit("usage", "unknown");
  }
  if (said.link) {
    f.link = said.link;
    if (said.link.reached || said.link.outdated) emit("compatibility", said.link.outdated ? "outdated" : "supported");
  }
  if ("resting" in said) f.resting = said.resting;
  if (!("link" in said || "host" in said || "presence" in said || "pairing" in said || "resting" in said)) return;
  const host = said.host;
  if (typeof host?.connected === "boolean") {
    if (!host.connected || (f.connected && f.since !== host.since)) f.attendance = null;
    f.connected = host.connected;
    f.since = host.since;
  }
  if (host?.attendance) f.attendance = host.attendance;
  if (said.presence === null) f.attendance = null;
  const a = f.attendance;
  const fresh = a && Date.now() - a.heard >= 0 && Date.now() - a.heard < 86400000;
  const reached = f.link?.reached;
  const light = !reached
    ? f.link && !f.link.trying
      ? "red"
      : "checking"
    : f.connected === false
      ? "orange"
      : !fresh
        ? "waitingForStatus"
        : a.attended
          ? "green"
          : a.agent === "Echo"
            ? "echo"
            : "yellow";
  f.echo = light === "echo" && f.status === "paired";
  if (!f.testing) emit("echo", f.echo ? "available" : "unavailable");
  emit("activity", f.resting ? "resting" : reached ? "live" : "checking");
  const checked = date(f.link?.since);
  const agent = fresh ? a.agent || "" : "";
  const signed = fresh ? date(a.heard) : "";
  // Only the presentation can be held. Echo and delivery still use the current facts.
  const paired = f.status === "paired" && !f.blocked && f.id && f.device;
  if (paired && !f.resting && reached && typeof f.connected === "boolean") {
    f.lastPath = { channel: f.id, device: f.device, light, checked, agent, signed };
  }
  if (paired && f.resting) {
    const saved = f.lastPath?.channel === f.id && f.lastPath.device === f.device ? f.lastPath : null;
    emit("light", saved?.light ?? "checking", saved?.checked ?? "", saved?.agent ?? "");
    emit("signal", "signed", saved?.signed ?? "");
    emit("inboxNotice", "lastConnection", saved?.checked ?? "", "");
    return;
  }
  emit("light", light, checked, agent);
  emit("signal", "signed", signed);
  const notice =
    f.status !== "paired"
      ? f.status === "unpaired"
        ? "notPaired"
        : f.status
      : {
          green: "clear",
          red: "unreachable",
          checking: "checking",
          yellow: "unattended",
          echo: "echo",
          orange: f.since ? "computerOffline" : "neverConnected",
          waitingForStatus: "waiting",
        }[light];
  emit("inboxNotice", notice, date(f.since), fresh ? a.reason || "" : "");
}
