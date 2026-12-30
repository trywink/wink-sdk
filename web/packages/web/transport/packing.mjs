// Makes the files of a task shorter with WinkTransfer, which only some computers can open.

// How long ago the computer may have said what it opens, and how long a file may take to pack, in milliseconds.
const RECENT = 86_400_000;
const PACKING_TIME = 15_000;
// What a packet has before its content.
const HEADER_BYTES = 36;

// Whether the computer opens packets, or null when it is not known.
// Only the signed inbox for this channel can advertise the WNKT1 decoder.
export async function capability(store, raw = false, requestPresence) {
  const { presence, presenceHeard } = (await store.get("inbox")) ?? {};
  // Recent by when it arrived here. The computer's clock may be far from this one: the time it signed only orders.
  const age = Date.now() - presenceHeard;
  const isRecent = age >= 0 && age <= RECENT;
  if (!isRecent || !presence) {
    requestPresence?.();
    return null;
  }
  return presence.handles?.winkTransfer === 1 && (!raw || presence.handles.winkTransferRaw === 1);
}

// How a file is packed: "raw" the text of a page, "png" and "audio". Null when it goes as it is.
export function packetKind({ name, contentType }, { view, recording, attachments }) {
  const has = member => attachments.some(attachment => attachment.name === member);
  const isPageCapture = view && has("page.html") && has("strokes.svg");
  if (isPageCapture && name === "page.html" && contentType === "text/html") return "raw";
  if (isPageCapture && name === "strokes.svg" && contentType === "image/svg+xml") return "raw";
  if (recording?.kind === "page") {
    if (/^frame-\d{4}\.html$/.test(name) && contentType === "text/html") return "raw";
    if (name === "timeline.json" && contentType === "application/json") return "raw";
  }
  if (contentType === "image/png" && /\.png$/i.test(name)) return "png";
  return contentType === "audio/mp4" && /\.m4a$/i.test(name) ? "audio" : null;
}

// A browser cannot convert a finished video as iOS does. It records at the target bit rate and says why it stays as it is.
export const videoNote = ({ contentType }) =>
  contentType?.startsWith("video/") ? { videoTransfer: { codec: "original", originalReason: "unsupported" } } : {};

// The packet, or undefined when it would not be shorter or cannot be made.
export async function pack(kind, blob, singlePage = false) {
  let worker;
  let timer;
  try {
    const bytes = await new Promise((resolve, reject) => {
      worker = packWorker();
      timer = setTimeout(reject, PACKING_TIME);
      worker.onmessage = ({ data }) => (data === false ? reject() : resolve(data));
      worker.onerror = worker.onmessageerror = reject;
      worker.postMessage({ kind, blob, singlePage });
    });
    if (bytes instanceof Uint8Array && bytes.length > HEADER_BYTES && bytes.length < blob.size) return bytes;
    console.debug("WinkTransfer: no savings");
  } catch {
    console.warn("WinkTransfer: encoder unavailable");
  } finally {
    clearTimeout(timer);
    worker?.terminate();
  }
}

// Each address is written whole where it is used: it is how a bundler finds the worker. In two branches, so that each build
// keeps only its own.
function packWorker() {
  let worker;
  if (typeof WINK_CLASSIC !== "undefined" && WINK_CLASSIC) {
    const url = new URL(/* @vite-ignore */ "./transport/generated/pack-worker.mjs", import.meta.url);
    worker = new Worker(trusted(url), { type: "module" });
  } else {
    worker = new Worker(new URL("./generated/pack-worker.mjs", import.meta.url), { type: "module" });
  }
  return worker;
}

// A page may ask for Trusted Types. This policy gives the worker's own address and nothing else.
let policy;
let address;
function trusted(url) {
  address = url.href;
  try {
    policy ??= globalThis.trustedTypes?.createPolicy("wink-worker", { createScriptURL: () => address });
  } catch {
    // The page does not allow it.
  }
  return policy ? policy.createScriptURL("") : url;
}
