// How this browser becomes a device of a channel, and what it remembers of that.
import { deviceIdentity, enrolment, forgetIdentity, hex, invitationId, parseReference, readInvitation } from "../sealed/index.mjs";
import { isRefusedForGood, pauseAfter } from "./relay.mjs";

// The device is one of the channel already.
const isAlreadyDevice = error => ["used", "device_exists"].includes(error.code);

// Answers the invitation of a code, once it is known to be the computer's.
async function answerInvitation(connection, reference) {
  const { channel, secret } = parseReference(reference);
  if (hex(channel) !== connection.channel) throw Object.assign(new Error("wrong channel"), { status: 400 });
  const bytes = await connection.request("/invitations/" + hex(invitationId(secret)), "GET", null, false);
  const invitation = await readInvitation(reference, bytes);
  if (!invitation.open) throw Object.assign(new Error(invitation.drop), { status: 400, code: invitation.drop });
  return { invitation, answer: await enrolment(connection.ctx.device, invitation, connection.label) };
}

const postDevice = (connection, answer) => connection.request("/devices", "POST", answer, false);

// Answers for one that is a device of this channel already. Nothing changes for it, but its computer waits for whoever has
// the code, and nobody else may link with it.
export async function answerAgain(connection, reference) {
  const { invitation, answer } = await answerInvitation(connection, reference);
  if (hex(invitation.hostSigning) !== hex(connection.ctx.pin.hostSigning)) throw Object.assign(new Error("wrong host"), { status: 400 });
  for (let canRepeat = true; ; canRepeat = false) {
    try {
      return await postDevice(connection, answer);
    } catch (error) {
      if (isAlreadyDevice(error)) return;
      if (!canRepeat || isRefusedForGood(error)) throw error;
    }
    await new Promise(resolve => setTimeout(resolve, pauseAfter(0)));
  }
}

// Gives the computer that this browser is linked to, and links it first when there is an invitation. Null when there is
// neither.
export function linkedHost(connection) {
  const { ctx } = connection;
  return ctx.store.lock("pair", async () => {
    const saved = await ctx.store.get("host");
    // Each channel gets its own key: the relay binds a key to one channel for good. A link that exists keeps its key.
    const slot = saved?.slot ?? connection.base;
    ctx.device = await deviceIdentity(slot);

    let host = saved?.retired ? null : saved;
    if (!host && connection.reference) {
      const { invitation, answer } = await answerInvitation(connection, connection.reference);
      host = {
        slot,
        channel: invitation.channel,
        hostSigning: invitation.hostSigning,
        hostReceiving: invitation.hostReceiving,
        device: hex(ctx.device.kid),
        pending: answer,
      };
      await ctx.store.put("host", host);
      connection.reference = null;
    }
    if (!host || host.device !== hex(ctx.device.kid)) return null;
    await connection.restoreBlock(host.device);
    if (host.pending) await finishLink(connection, host, slot);
    return host;
  });
}

// Hands the answer to Wink Cloud. It is kept until then, so that a link cut halfway goes on.
async function finishLink(connection, host, slot) {
  const { ctx } = connection;
  connection.say("pending");
  try {
    host.pairedAt = (await postDevice(connection, host.pending)).pairedAt;
  } catch (error) {
    if (!isAlreadyDevice(error)) {
      if (isRefusedForGood(error)) {
        const nextSlot = error.code === "link_conflict" ? crypto.randomUUID() : slot;
        await ctx.store.put("host", { slot: nextSlot, retired: true });
        connection.stop();
        ctx.receive({ pairing: "unpaired", pairingError: error.code });
      }
      throw error;
    }
  }
  delete host.pending;
  await ctx.store.put("host", host);
}

// Forgets a link that is no more, unless another tab has made a new one meanwhile.
export function forgetLink({ store }, old) {
  return store.lock("retire", async () => {
    const current = await store.get("host");
    if (!current || current.device !== old?.device) return;
    await store.put("host", { slot: crypto.randomUUID(), retired: true });
    await store.del("inbox");
    await store.del("lastLinkedDevice");
    await store.del("blocked:" + current.device);
    await forgetIdentity(current.slot).catch(() => {}); // The link is over all the same.
  });
}

// Whether this browser is, or is about to be, the device of a link that is kept.
export async function hasSavedLink({ store, device }) {
  const saved = await store.get("host");
  return Boolean(saved && !saved.retired && device && saved.device === hex(device.kid));
}
