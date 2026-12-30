import { Codec, MediaKind, loadWinkTransfer } from "@trywink/transfer";
import wasmUrl from "@trywink/transfer/wink_transfer.wasm?url&no-inline";

// The signed winkTransfer: 1 flag only promises the original WNKT1 codecs.
const receiver = [Codec.UNCOMPRESSED, Codec.WEBP_LOSSLESS, Codec.DELTA_BROTLI6, Codec.BROTLI9];

async function pack({ blob, kind, singlePage }) {
  if (![MediaKind.PNG, MediaKind.AUDIO, MediaKind.RAW].includes(kind) || blob.size > 64 * 1024 * 1024)
    throw Error("Unsupported attachment");
  const transfer = await loadWinkTransfer(new Request(wasmUrl, { credentials: "omit", redirect: "error" }));
  // Use memory even in private WebKit sessions where OPFS may be unavailable.
  const codec = kind === MediaKind.RAW && singlePage ? Codec.BROTLI9 : Codec.DEFAULT;
  const packet = await transfer.compressBlob(kind, blob, { receiver, codec });
  return packet.size < blob.size ? new Uint8Array(await packet.arrayBuffer()) : null;
}

self.onmessage = async ({ data }) => {
  try {
    const bytes = await pack(data);
    self.postMessage(bytes, bytes ? [bytes.buffer] : []);
  } catch {
    self.postMessage(false);
  } finally {
    self.close();
  }
};
