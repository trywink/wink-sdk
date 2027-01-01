// Uploads a sealed file in parts, and goes on from the last one after a cut.
import { hex, sealFile } from "../sealed/index.mjs";
import { sealedSize, tooLarge } from "./limits.mjs";
import { isAccessRefusal, relayRefusal } from "./relay.mjs";

const ID = /^[a-f0-9]{32}$/;
const SMALLEST_PART = 5 * 1024 * 1024;
const LARGEST_PART = 64 * 1024 * 1024;
// The caps that storage itself, when it is the relay, answers for.
const STORAGE_CAPS = ["weekly_media", "service_media"];

const isPartSize = size => Number.isSafeInteger(size) && size >= SMALLEST_PART && size <= LARGEST_PART;

// A minute, and what the bytes take at 320 kbit/s. The address of a file sent whole lives five minutes.
const partDeadline = bytes => Math.min(270_000, 60_000 + Math.ceil(bytes / 40));

export async function readAttachment(blob) {
  let timer;
  try {
    return await Promise.race([
      blob.arrayBuffer(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject({ status: 400, code: "invalid_media" }), 10_000);
      }),
    ]);
  } catch (error) {
    if (error?.name === "NotReadableError") throw { status: 400, code: "invalid_media" };
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

// `job`: what is kept of this upload, which `save` writes after each step.
export async function upload(ctx, blob, media, job, save, bounded = false) {
  if ((job.ciphertext?.length ?? sealedSize(blob.size)) > ctx.maxFileBytes) throw tooLarge();
  if (!job.ciphertext) {
    Object.assign(job, await sealFile(new Uint8Array(await readAttachment(blob))), { etags: [] });
    await save();
  }
  const isResumed = Boolean(job.id);
  for (let attempt = 0; ; attempt++) {
    const isLast = attempt === 1;
    try {
      return await uploadParts(ctx, media, job, save, bounded);
    } catch (error) {
      if (error instanceof RepeatedBadCompletion) throw error;
      // An upload that goes on can be refused under limits that changed meanwhile.
      const isOutdated = isResumed && !isLast && error.status === 400 && error.code === "invalid_media";
      const isLost = isOutdated || error.code === "unknown" || error.code === "bad_file";
      if (!isLost && (error.status || isLast)) throw error;
      if (isLost) {
        // A fresh multipart upload cannot reuse ETags from an expired ID.
        delete job.id;
        job.etags = [];
        await save();
        if (isLast) throw new Error("expired upload");
      } else await new Promise(resolve => setTimeout(resolve, 1000 + Math.random() * 500));
    }
  }
}

export class RepeatedBadCompletion extends Error {}

async function uploadParts(ctx, media, job, save, bounded) {
  const { request } = ctx;
  const size = job.ciphertext.length;
  let grant = null;
  if (!job.id) {
    grant = await request("/files", "POST", { size, ...media, singlePut: true });
    if (!ID.test(grant.id) || !isPartSize(grant.partSize)) throw new Error("upload grant");
    Object.assign(job, { id: grant.id, partSize: grant.partSize, etags: [] });
    await save();
  }
  const { id, partSize } = job;
  const path = "/files/" + id;
  if (!isPartSize(partSize)) throw new Error("part size");
  const count = Math.ceil(size / partSize);
  if (job.etags.length > count) throw new Error("part count");
  if (job.etags.length < count) {
    grant ??= await request(path + "/upload");
    if (grant.partSize !== partSize || grant.parts?.length !== count) throw new Error("part count");
    for (let index = job.etags.length; index < count; index++) {
      const part = job.ciphertext.subarray(index * partSize, (index + 1) * partSize);
      job.etags.push(await putPart(grant.parts[index], part, ctx));
      await save();
    }
  }
  try {
    await request(path + "/complete", "POST", { etags: job.etags });
  } catch (error) {
    // Limit renewal per persisted attachment, even when another send resumes the replacement.
    if (error.status === 400 && error.code === "bad_file" && error.data?.error === error.code) {
      if (job.renewedAfterCompletion) throw new RepeatedBadCompletion();
      if (bounded) job.renewedAfterCompletion = true;
    }
    throw error;
  }
  return { id, size, key: hex(job.key), sha256: hex(job.hash) };
}

// Part URLs are bearer capabilities. No session header, ambient credentials,
// referrer or redirect follows the ciphertext to storage.
async function putPart(address, part, { origin, block, checkAccess }) {
  const url = new URL(address);
  if (url.protocol !== "https:" && url.origin !== origin) throw new Error("insecure storage");
  // The socket may have closed access while the preceding part was on its way.
  checkAccess?.();
  const response = await fetch(url, {
    method: "PUT",
    body: part,
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(partDeadline(part.byteLength)),
  });
  if (url.origin === origin && [403, 429].includes(response.status)) {
    const error = await relayRefusal(response);
    if (isAccessRefusal(error)) {
      await block?.(error.code, error.data.retryAt);
      throw error;
    }
    const isLimit = error.code === "file_budget" || (error.code === "over_cap" && STORAGE_CAPS.includes(error.data.cap));
    if (error.status === 429 && isLimit) throw error;
  }
  const etag = response.headers.get("etag");
  if (!response.ok || !etag) throw new Error("part failed");
  return etag;
}
