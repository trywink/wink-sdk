import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { frames } from "../Tools/frames.mjs";

const project = "/local/Project A";
const metadata = { scene: "Bosque 🌲", screen: "Pause", version: "5.5", platform: "Mac" };
const info = Buffer.from(JSON.stringify({ project, ...metadata }));
const pixels = Buffer.from([8, 24, 249, 0, 7, 45, 196, 128]);

function header(length, width = 2, height = 1) {
  const bytes = Buffer.alloc(12);
  bytes.writeUInt32LE(length);
  bytes.writeUInt32LE(width, 4);
  bytes.writeUInt32LE(height, 8);
  return bytes;
}

const message = Buffer.concat([header(info.length), info, pixels]);
const read = chunks => Array.fromAsync(frames(chunks));

test("split and coalesced Slate frames preserve RGBA, Unicode and only public labels", async () => {
  const expected = {
    project: createHash("sha256").update(project).digest("hex"),
    metadata: { engine: "Unreal Engine", ...metadata },
    width: 2,
    height: 1,
    rgba: Buffer.from([249, 24, 8, 255, 196, 45, 7, 255]).toString("base64"),
  };
  assert.deepEqual(await read([Buffer.concat([message, message])]), [expected, expected]);
  assert.deepEqual(await read([...message].map(byte => Buffer.from([byte]))), [expected]);
  assert.deepEqual(await read([]), []);
});

test("reject incomplete, oversized, malformed and cross-project frames", async () => {
  for (const [size, width, height] of [
    [0, 1, 1],
    [16385, 1, 1],
    [1, 0, 1],
    [1, 1, 0],
    [1, 8193, 1],
    [1, 1, 8193],
    [1, 4097, 4096],
    [1, 0xffffffff, 0xffffffff],
  ]) {
    await assert.rejects(read([header(size, width, height)]), /Invalid frame size/);
  }
  for (const end of [1, 11, 12, 13, message.length - 1]) {
    await assert.rejects(read([message.subarray(0, end)]), /Truncated frame/);
  }
  for (const data of [{}, { project: "" }, { project, scene: {} }, { project: "Other", ...metadata }]) {
    const bytes = Buffer.from(JSON.stringify(data));
    await assert.rejects(read([message, header(bytes.length), bytes, pixels]), /Invalid frame labels/);
  }
});
