// The delivery of a task or of an edit, step by step. Each step is kept, so that one that is cut goes on where it was.
import { hex, sealFile, sealInstruction } from "../sealed/index.mjs";
import { bootstrap } from "./limits.mjs";
import { checkBudgets, declarations } from "./media.mjs";
import { iso, outcome } from "./outcome.mjs";
import { capability, pack, packetKind, videoNote } from "./packing.mjs";
import { documentBytes, MAX_DOCUMENT_BYTES, preflight } from "./preflight.mjs";
import { isAccessRefusal } from "./relay.mjs";
import { readAttachment, RepeatedBadCompletion, upload } from "./upload.mjs";

const MAX_ATTACHMENTS = 32;
const MAX_PACKED_BYTES = 64 * 1024 * 1024;
// What a packet has before its content: a smaller file cannot be made shorter.
const PACKET_HEADER_BYTES = 36;
// The answers that say for sure that the task was not taken.
const definiteLimits = ["over_cap", "too_many_open", "file_budget", "rate_limited"];

const isSameFile = (file, attachment) => file?.[0] === attachment.name && file[1]?.size === attachment.size;

// What tells apart files with the same names and sizes, for edits and fresh uploads. It never leaves this browser.
async function filesDigest(files) {
  const digests = [];
  for (const [, blob] of files) {
    const digest = await crypto.subtle.digest("SHA-256", await readAttachment(blob));
    digests.push(hex(new Uint8Array(digest)));
  }
  return digests.join(".");
}

function isTextTooLong(text, policy = bootstrap) {
  if (documentBytes(text) > policy.textBytes) return true;
  let left = policy.textCharacters;
  for (const _ of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)) {
    if (--left < 0) return true;
  }
  return false;
}

export class Delivery {
  // `previousID`: the id that the task had, when Wink Cloud would not take it under that one.
  constructor(ctx, manifest, files, { edit = false, previousID } = {}) {
    this.ctx = ctx;
    this.manifest = manifest;
    this.files = files;
    this.edit = edit;
    this.previousID = previousID;
    this.key = (edit ? "edit:" : "send:") + manifest.id;
    this.source = JSON.stringify(manifest);
    this.attachments = manifest.attachments || [];
    // Whether the envelope left in this attempt.
    this.left = false;
  }

  // A step gives what to answer when it is the last one, or nothing when the next one follows.
  async run() {
    const early = (await this.load()) ?? (await this.checkText());
    if (early) return early;

    this.repeated = Boolean(this.job.attempted);
    this.packets = this.attachments.map((attachment, index) => this.packetOf(attachment, index));
    try {
      return (await this.prepare()) ?? (await this.submit());
    } catch (error) {
      return this.fail(error);
    }
  }

  save() {
    return this.ctx.store.put(this.key, this.job);
  }

  startOver() {
    this.job = { device: hex(this.ctx.device.kid), source: this.source, renewedFrom: this.job?.renewedFrom };
  }

  // What is left of an earlier attempt.

  async load() {
    this.job = (await this.ctx.store.get(this.key)) || (this.edit ? undefined : await this.takeUploads());
    if (this.job && this.job.device !== hex(this.ctx.device.kid)) return { refused: "notPaired" };

    const isSameSource = this.job?.source === this.source;
    if (this.job && !isSameSource && !this.edit) return { refused: "cannotSeal" };
    const original = !this.edit && !this.job?.attempted && !this.job?.answer && (this.job?.renewedFrom || this.job?.identity);
    if ((this.edit || original) && isSameSource && this.files.length) {
      if (!this.files.every((file, index) => this.attachments[index] && isSameFile(file, this.attachments[index])))
        return { refused: "cannotSeal" };
      try {
        this.digest = await filesDigest(this.files);
      } catch {
        return { refused: "invalidMedia", code: "invalid_media" };
      }
      if (original && original !== this.digest) return { refused: "cannotSeal" };
      if (this.edit && this.job.identity !== this.digest) this.job = null;
    }
    if (this.job?.answer && isSameSource) return this.job.answer;
    if (!this.job || !isSameSource) this.startOver();
  }

  // What was uploaded for this task under the id that Wink Cloud would not take.
  async takeUploads() {
    if (!this.previousID) return;
    const { store, device } = this.ctx;
    const key = "send:" + this.previousID;
    const saved = await store.get(key);
    if (!saved) return;
    await store.del(key);

    const isThisTask = saved.source === JSON.stringify({ ...this.manifest, id: this.previousID });
    if (saved.device !== hex(device.kid) || !saved.refusedID || !isThisTask) return;
    const { bytes, attempted, answer, refusedID, ...job } = saved;
    return { ...job, source: this.source, manifest: { ...job.manifest, id: this.manifest.id } };
  }

  async checkText() {
    // Only an uncertain delivery can replay its exact, already attempted envelope.
    const isReplay = this.job.bytes && this.job.attempted;
    if (isReplay || !isTextTooLong(this.manifest.text ?? "", this.ctx.policy)) return;
    // No envelope was delivered. A shortened draft can reuse this id.
    if (this.job.media || this.job.bytes) await this.ctx.store.del(this.key);
    return { refused: "tooLarge", code: "text_too_long" };
  }

  // The packets of WinkTransfer, which only some computers can open.

  packetOf(attachment, index) {
    const canBePacked = !attachment.file && attachment.size > PACKET_HEADER_BYTES && attachment.size <= MAX_PACKED_BYTES;
    return canBePacked && (this.ctx.winkTransfer || this.isPacked(index)) && packetKind(attachment, this.manifest);
  }

  isPacked(index) {
    return this.job.parts?.[index]?.packed || this.job.manifest?.attachments?.[index]?.file?.transfer;
  }

  hasUploadedPackets() {
    return this.job.manifest?.attachments?.some(({ file }, index) => file?.transfer && !this.attachments[index].file);
  }

  // Whether the computer opens what this delivery has packed, or null when it is not known.
  canOpenPackets() {
    const hasRaw = this.packets.some((kind, index) => kind === "raw" && this.isPacked(index));
    return capability(this.ctx.store, hasRaw, this.ctx.requestPresence);
  }

  // Everything up to the sealed envelope.

  async prepare() {
    const canChange = this.job.bytes && !this.repeated;
    if (canChange && this.hasUploadedPackets() && (await this.canOpenPackets()) === false) this.startOver();
    if (this.job.bytes) return;

    const rawBytes = this.attachments.reduce(
      (total, attachment) => total + (packetKind(attachment, this.manifest) === "raw" ? attachment.size : 0),
      0,
    );
    if (this.attachments.length > MAX_ATTACHMENTS || rawBytes > MAX_PACKED_BYTES) return { refused: "tooLarge" };

    const packs = this.packets.some(Boolean) ? await this.canOpenPackets() : false;
    if (packs === null) return "unreachable";
    // Nothing was attempted, so it can be made again from its files when the computer no longer opens packets.
    if (!packs && (this.job.parts?.some(part => part?.packed) || this.hasUploadedPackets())) this.startOver();

    if (!this.job.media) {
      if (this.attachments.some((attachment, index) => !attachment.file && !isSameFile(this.files[index], attachment)))
        return { refused: "cannotSeal" };
      await this.describe(packs);
    }
    this.job.parts ??= [];
    if (this.job.parts.some(part => part?.packed)) await this.save();
    const refusal = await preflight(this.ctx, this.job.manifest, this.job.media, this.job.parts);
    return refusal ?? (await this.uploadFiles()) ?? (await this.seal());
  }

  // Packs what can be packed, and finds what to declare of each file.
  async describe(packs) {
    const { job, manifest, files, ctx } = this;
    job.manifest = structuredClone(manifest);
    job.parts = [];
    if (packs) await this.packFiles();
    job.media = await declarations(manifest, files, ctx.maxFileBytes, ctx.measureMedia, job.parts, ctx.policy);
    if (files.length && (this.edit || this.attachments.every(attachment => !attachment.file))) {
      try {
        job.identity = this.digest || (await filesDigest(files));
      } catch {
        throw { status: 400, code: "invalid_media" };
      }
    }
    if (this.attachments.some(({ file }) => file)) await this.keepDeclarations();
  }

  async packFiles() {
    for (const [index, kind] of this.packets.entries()) {
      if (!kind || (kind === "raw" && !(await capability(this.ctx.store, true)))) continue;
      const packet = await pack(kind, this.files[index][1], this.attachments[index].name === "page.html");
      if (packet) this.job.parts[index] = { ...(await sealFile(packet)), packed: true, etags: [] };
    }
  }

  // An edit declares the files that were already there as they were. Without that, every file of a recording is marked as
  // one, even its voice.
  async keepDeclarations() {
    const declared = await this.ctx.store.get("flags:" + this.manifest.id);
    for (const [index, { file, contentType }] of this.attachments.entries()) {
      if (!file) continue;
      const before = declared?.[file.id];
      const looksRecorded = Boolean(this.manifest.recording) || contentType?.startsWith("video/") === true;
      this.job.media[index] = { mediaType: before?.mediaType, recording: before?.recording ?? looksRecorded };
    }
  }

  async uploadFiles() {
    const { job } = this;
    for (const [index, attachment] of (job.manifest.attachments || []).entries()) {
      if (attachment.file) continue;
      if (!isSameFile(this.files[index], attachment)) return { refused: "cannotSeal" };
      const isPacked = job.parts[index]?.packed;
      if (isPacked && !(await this.canOpenPackets())) return "unreachable";

      job.parts[index] ??= {};
      // A refused envelope already consumed the replacement for every attachment.
      if (job.renewedFrom && !this.edit && !this.repeated) job.parts[index].renewedAfterCompletion = true;
      attachment.file = await upload(
        this.ctx,
        this.files[index][1],
        job.media[index],
        job.parts[index],
        () => this.save(),
        !this.edit && !this.repeated,
      );
      Object.assign(attachment.file, isPacked ? { transfer: "wnkt1", sourceSize: attachment.size } : videoNote(attachment));
      // Keep the budget after discarding the completed multipart state.
      if (job.parts[index].renewedAfterCompletion) job.renewedUpload = true;
      job.parts[index] = null;
      await this.save();
    }
  }

  async seal() {
    const text = JSON.stringify(this.job.manifest);
    if (documentBytes(text) > MAX_DOCUMENT_BYTES) return { refused: "tooLarge" };
    const flags = this.job.media.map(({ recording }) => recording);
    try {
      this.job.bytes = await sealInstruction(this.ctx.device, this.ctx.pin, text, flags);
    } catch {
      return { refused: "cannotSeal" };
    }
  }

  // The envelope.

  async submit() {
    const { job, ctx } = this;
    if (!this.repeated) {
      if (this.hasUploadedPackets() && !(await this.canOpenPackets())) return "unreachable";
      checkBudgets(job.manifest, job.media, job.bytes.byteLength, ctx.policy);
    }
    // With no network nothing leaves, and there is no doubt of it later.
    if (globalThis.navigator?.onLine === false) return "unreachable";
    job.attempted = true;
    await this.save();
    this.left = true;

    const { id } = this.manifest;
    const result = this.edit ? await ctx.request("/envelopes/" + id, "PUT", job.bytes) : await ctx.request("/envelopes", "POST", job.bytes);
    if (job.media?.length) {
      const declared = job.manifest.attachments.map(({ file }, index) => [file.id, job.media[index]]);
      await ctx.store.put("flags:" + id, Object.fromEntries(declared));
    }
    job.answer = { accepted: job.manifest, expires: iso(result.expires), counted: result.counted };
    delete job.bytes;
    await this.save();
    return job.answer;
  }

  // Finds what an error means, and what of this delivery is kept for the next attempt.
  async fail(error) {
    const { job, edit, repeated, left } = this;
    if (!left && !edit && !repeated && error instanceof RepeatedBadCompletion) {
      job.answer = { refused: "badFile", code: "bad_file" };
      await this.save();
      return job.answer;
    }
    const answer = outcome(error, { id: this.manifest.id, edit, repeated, envelope: left });

    // A refusal only rules out this attempt. An earlier one without an answer remains uncertain.
    const isLimit = error.status === 429 && definiteLimits.includes(error.code);
    if (left && !repeated && error.data?.error === error.code && (isLimit || isAccessRefusal(error))) {
      job.attempted = false;
      await this.save();
    }

    // A first POST with an expired reservation can be made again once, with the same id and the original files.
    const canRenew = answer.refused === "badFile" && !job.renewedFrom && !job.renewedUpload && job.identity && this.attachments.length;
    if (canRenew && this.attachments.every((attachment, index) => !attachment.file && isSameFile(this.files[index], attachment))) {
      this.startOver();
      this.job.renewedFrom = job.identity;
      await this.save();
      return "unreachable";
    }

    const isTooOld = error.code === "id_too_old";
    const isRefusedTask = left && !edit && error.status === 422;
    const isFinal = ["badFile", "uncertain"].includes(answer.refused) || isRefusedTask || (isTooOld && answer !== "unreachable");
    if (!answer.newID && isFinal) {
      job.answer = answer;
      if (answer.refused !== "uncertain") delete job.bytes;
      await this.save();
      return answer;
    }
    if (answer.newID && isTooOld && job.media?.length) {
      job.refusedID = true;
      // Another tab reads this too: what Wink Cloud refused is no doubt.
      job.attempted = false;
      await this.save();
      return answer;
    }
    const canBeRepeated = answer === "unreachable" || answer.retryAt || answer.refused === "tooManyOpen";
    if (!canBeRepeated) await this.ctx.store.del(this.key);
    return answer;
  }
}
