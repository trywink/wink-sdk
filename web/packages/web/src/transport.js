// The transport: the one way between the overlay and the outside, with the verbs, the answers and the rules of the iOS
// SDK's `WinkTransport` (ios/Sources/Wink/Transport/WinkTransport.swift, which also says where the two SDKs differ). The sealed one is
// transport/channel.mjs, for docs/SEALED-FORMAT.md. Each channel has its own:
//
//   connect(receive)  Called once, first: from then on, what the other side says is handed to receive(said) as it
//                     comes. `said` has any of receipts [...], entries [...], presence (docs/PROTOCOL.md#the-messages),
//                     link { reached, since } and host { connected, since, attendance } (docs/PROTOCOL.md#the-light),
//                     pairing ("unpaired", "pending", "paired" or "revoked") with its deviceID, and policy, the plan's
//                     limits. receive returns true when that is kept, or left out on purpose: only that is
//                     acknowledged, and the rest is said again later.
//   refresh()         A round: what is new reaches receive before it resolves. True when the other side was reached.
//   send(manifest, files, before)
//                     A new instruction and its files, [name, Blob] pairs. After { newID }, `before` is the id it
//                     had: what was uploaded under that one can go with this one.
//   edit(manifest, files)
//                     Replaces the whole of one sent and not taken yet: a new text goes on how it last went, new files
//                     on a manifest built afresh.
//   withdraw(id)      Takes back one sent and not taken yet.
//   release(id)       Optional: what is kept of that one is no longer needed.
//   wake()            Optional: the network or the page is back, so a wait between attempts ends.
//   forget()          Optional: another channel took this one's place, and what is kept of it goes.
//
// send, edit and withdraw resolve to one of:
//
//   "accepted"        Or { accepted, expires }: the instruction as it travelled, which the next edit is built on, and
//                     when the other side lets it go if the computer has not taken it.
//   "taken"           The computer has it already: too late. A correction or a cancellation follows.
//   "unreachable"     It is tried again on a later round.
//   "gone"            The other side holds it no longer. Of a send, that it may have it and the id is too old to ask
//                     again: a new one could make a second task. A send or an edit then shows as expired.
//   { newID: true, clockOffset }
//                     A send whose id cannot be used, of which the other side has nothing. The overlay owns the ids:
//                     it makes another, by its clock corrected by those seconds, and sends it again.
//   { refused: reason, code, cap, retryAt, clockOffset }
//                     `reason` is overCap, tooManyOpen, tooLarge, invalidMedia, notActive, notPaired, cannotSeal,
//                     withdrawn, badFile, idTooOld, uncertain (the other side may have it) or other; `code`, the
//                     relay's own word; `cap`, which limit. With `retryAt`, it is tried again then. Without it, a
//                     refused send ends the instruction, and a refused edit or withdrawal only itself: the row is again
//                     as it last went. tooManyOpen ends nothing: the instruction waits here. idTooOld brings
//                     `clockOffset`, for the id it is sent again under.
//
// What a transport holds to:
// - A send for an id is always the same instruction: until it is answered, the overlay hands the one it first handed,
//   and a change made meanwhile follows as an edit. The transport keeps the bytes it sealed, across restarts, and sends
//   those again: sealed anew they are other bytes, which the relay refuses as `409 id_taken` though it holds the first
//   ones.
// - Without knowing that the other side has nothing of it, it never asks for a new id.
// - An id from before the pairing, or from the 10 minutes after it by the relay's clock, may wait there under the
//   identity this device had before. Its `404` to a withdrawal is { refused: "notPaired" }, not "gone": the row
//   stays. So is every one when the time of the pairing is not known.

// Where nothing leaves and nothing comes: a channel with no relay.
export const NOWHERE = {
  connect() {},
  refresh: async () => false,
  send: async () => "unreachable",
  edit: async () => "unreachable",
  withdraw: async () => "unreachable",
};

// What a send, an edit or a withdrawal came to: { is, went, reason, code, retryAt }.
export function outcomeOf(answer) {
  if (["accepted", "taken", "unreachable", "gone"].includes(answer)) return { is: answer };
  if (!answer || typeof answer !== "object") return { is: "unreachable" };
  const { newID, accepted, refused, clockOffset } = answer;
  if (newID) return { is: "newID", clockOffset: typeof clockOffset === "number" ? clockOffset : null };
  if (accepted) {
    const went = typeof accepted === "object" ? accepted : null;
    return { is: "accepted", counted: answer.counted, went, expires: timeOf(answer.expires) };
  }
  if (!refused) return { is: "unreachable" };
  return {
    is: "refused",
    reason: String(refused),
    clockOffset: Number.isFinite(clockOffset) ? clockOffset : undefined,
    code: answer.code,
    cap: capOf(answer),
    retryAt: timeOf(answer.retryAt),
  };
}

// Null when there is none, or it is no date.
function timeOf(text) {
  const time = text ? Date.parse(text) : Number.NaN;
  return Number.isNaN(time) ? null : time;
}

function capOf({ refused, cap }) {
  if (refused === "overCap") return cap || "other";
  return cap === "space" ? cap : undefined;
}
