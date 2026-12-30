// Checks a task against every limit before anything of it is uploaded.
import { sealInstruction } from "../sealed/index.mjs";
import { sealedSize } from "./limits.mjs";
import { checkBudgets } from "./media.mjs";
import { videoNote } from "./packing.mjs";

export const MAX_DOCUMENT_BYTES = 65532;
export const documentBytes = text => new TextEncoder().encode(text).length;

// Upload references have fixed-width hex fields. The only variable-width
// value is the ciphertext length, known before sealing the file. Measure a
// private copy with the real serializer so padding and metadata count too.
export async function preflight(ctx, manifest, media, parts) {
  if (!manifest.attachments?.some(({ file }) => !file)) {
    checkBudgets(manifest, media, 0, ctx.policy);
    return undefined;
  }
  const preview = withStandIns(manifest, parts);
  checkBudgets(preview, media, 0, ctx.policy);
  const text = JSON.stringify(preview);
  if (documentBytes(text) > MAX_DOCUMENT_BYTES) return { refused: "tooLarge" };
  const flags = media.map(({ recording }) => recording);
  let envelope;
  try {
    envelope = await sealInstruction(ctx.device, ctx.pin, text, flags);
  } catch {
    return { refused: "cannotSeal" };
  }
  checkBudgets(preview, media, envelope.byteLength, ctx.policy);
}

// Stand-ins for the references of the files not uploaded yet, which are never persisted or passed to the relay.
function withStandIns(manifest, parts) {
  const preview = structuredClone(manifest);
  const used = new Set(preview.attachments.map(({ file }) => file?.id));
  let count = 0;
  const unusedID = () => {
    let id;
    do id = (++count).toString(16).padStart(32, "0");
    while (used.has(id));
    return id;
  };
  for (const [index, attachment] of preview.attachments.entries()) {
    if (attachment.file) continue;
    const part = parts[index];
    attachment.file = {
      id: unusedID(),
      ...(part?.packed && { transfer: "wnkt1", sourceSize: attachment.size }),
      ...videoNote(attachment),
      size: part?.ciphertext?.length ?? sealedSize(attachment.size),
      key: "0".repeat(64),
      sha256: "0".repeat(64),
    };
  }
  return preview;
}
