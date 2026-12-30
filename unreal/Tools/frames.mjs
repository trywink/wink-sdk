import { createHash } from "node:crypto";

// Slate returns BGRA. Its alpha can be zero even on a visible viewport.
function opaquePixels(pixels) {
  for (let i = 0; i < pixels.length; i += 4) {
    const blue = pixels[i];
    pixels[i] = pixels[i + 2];
    pixels[i + 2] = blue;
    pixels[i + 3] = 255;
  }
  return pixels.toString("base64");
}

// WinkFrame.h writes three little-endian lengths, UTF-8 labels and raw pixels to the child's stdin.
export async function* frames(source) {
  const header = Buffer.alloc(12);
  let frame;
  let offset = 0;
  let profile;
  for await (const chunk of source) {
    let start = 0;
    while (start < chunk.length) {
      const current = frame ?? header;
      const copied = chunk.copy(current, offset, start);
      offset += copied;
      start += copied;
      if (offset !== current.length) continue;
      offset = 0;
      const length = header.readUInt32LE(0);
      const width = header.readUInt32LE(4);
      const height = header.readUInt32LE(8);
      if (!frame) {
        const badSize = !width || !height || width > 8192 || height > 8192 || width * height > 4096 * 4096;
        if (!length || length > 16384 || badSize) throw Error("Invalid frame size");
        frame = Buffer.alloc(length + width * height * 4);
        continue;
      }
      const info = new TextDecoder("utf-8", { fatal: true }).decode(frame.subarray(0, length));
      const { project, scene, screen, version, platform } = JSON.parse(info);
      const labels = [scene, version, platform, screen ?? ""];
      if (!project || typeof project !== "string" || labels.some(label => typeof label !== "string")) throw Error("Invalid frame labels");
      const digest = createHash("sha256").update(project).digest("hex");
      profile ??= digest;
      if (profile !== digest) throw Error("Invalid frame labels");
      const metadata = { engine: "Unreal Engine", scene, screen, version, platform };
      yield { project: digest, metadata, width, height, rgba: opaquePixels(frame.subarray(length)) };
      frame = null;
    }
  }
  if (frame || offset) throw Error("Truncated frame");
}
