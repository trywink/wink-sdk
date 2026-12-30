import { build, normalizePath } from "vite";
import { cp } from "node:fs/promises";
import { fileURLToPath } from "node:url";

// The dev middleware also runs outside Vite. Produce a self-contained worker
// directory with no optional audio/video transcoder.
const out = new URL("./transport/generated/", import.meta.url);
const source = new URL(".", import.meta.resolve("@trywink/transfer"));
await build({
  configFile: false,
  publicDir: false,
  base: "./",
  plugins: [
    {
      name: "wink-lossless-only",
      load(id) {
        // Only compressAsAac/H264/Hevc load this optional MPL module.
        if (id === normalizePath(fileURLToPath(new URL("internal/mediabunny.min.mjs", source))))
          return "throw Error('Transcoding unavailable in the attachment worker')";
      },
    },
  ],
  build: {
    outDir: fileURLToPath(out),
    emptyOutDir: true,
    modulePreload: false,
    assetsInlineLimit: 0,
    lib: { entry: fileURLToPath(new URL("./pack-worker.mjs", import.meta.url)), formats: ["es"] },
    rolldownOptions: {
      output: {
        codeSplitting: false,
        entryFileNames: "pack-worker.mjs",
        assetFileNames: "[name][extname]",
      },
    },
  },
});
for (const path of ["LICENSE", "THIRD_PARTY_NOTICES.md"]) {
  await cp(new URL(path, source), new URL(path, out), { recursive: true });
}
