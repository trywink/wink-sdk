// The device's side of the sealed channel. Pass only the host pinned by readInvitation.
import { fixed, hex, unhex } from "./bytes.mjs";
import { sealEnvelope } from "./envelope.mjs";
import { READER_BEHIND, idTime } from "./ids.mjs";
import { kid, receivingKeyProblem, signingKeyProblem } from "./keys.mjs";
import { openAs } from "./open-envelope.mjs";

export { hex, unhex } from "./bytes.mjs";
export { drawnConversation, taskLight } from "./conversation.mjs";
export { openFile, sealFile } from "./files.mjs";
export { readInvitation } from "./open-pairing.mjs";
export { canonicalOrigin } from "./origin.mjs";
export { enrolment, invitationId, parseReference, sessionProof } from "./pairing.mjs";
export { deviceIdentity, forgetIdentity } from "./storage.mjs";

export function sealInstruction(device, host, document, recordings = []) {
  const { id, kind, thread, refersTo, attachments = [] } = JSON.parse(document);
  const recipient = { kid: pinned(host), receivingPublicKey: host.hostReceiving };
  const files = (attachments ?? []).map(({ file }, index) => {
    if (!/^[0-9a-f]{32}$/.test(file.id) || typeof recordings[index] !== "boolean") throw new Error("file");
    return { id: unhex(file.id), size: file.size, recording: recordings[index] };
  });
  return sealEnvelope({
    kind: "instruction",
    channel: host.channel,
    sender: device,
    recipients: [recipient],
    id,
    about: followed({ kind, thread, refersTo }),
    files,
    document,
  });
}

// The instruction it follows, null when it is of a kind that follows none.
function followed({ kind, thread, refersTo }) {
  if (!["message", "correction", "cancellation"].includes(kind)) return null;
  const about = kind === "message" ? thread : refersTo;
  if (about == null) throw new Error("missing about");
  return about;
}

function pinned({ channel, hostSigning, hostReceiving }) {
  fixed(channel, 16);
  if (signingKeyProblem(hostSigning) || receivingKeyProblem(hostReceiving)) throw new Error("bad_key");
  return kid(hostSigning);
}

// The caller commits the result and replay state together before acknowledgement.
export function openDelivery(device, host, bytes, { now = Date.now(), seen, latestForgotten, presenceAt }) {
  const isTime = latestForgotten == null || Number.isSafeInteger(latestForgotten);
  if (!Number.isSafeInteger(now) || !Array.isArray(seen) || !isTime) throw new Error("reader state");
  const reader = {
    identity: device,
    kid: hex(device.kid),
    channel: host.channel,
    role: "device",
    senders: { [hex(pinned(host))]: host.hostSigning },
    now,
    seen,
    latestForgotten,
    presenceAt,
  };
  return openAs(reader, bytes);
}

// The ids seen that can still come again, and the time of the latest one that cannot.
export function pruneSeen(seen, latestForgotten, now = Date.now()) {
  const oldest = now - READER_BEHIND;
  const kept = [];
  let latest = latestForgotten;
  for (const id of seen) {
    const time = idTime(id);
    if (!Number.isFinite(time)) throw new Error("invalid replay id");
    if (time < oldest) latest = Math.max(latest ?? Number.NEGATIVE_INFINITY, time);
    else kept.push(id);
  }
  return { seen: kept, latestForgotten: latest };
}
