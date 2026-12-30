// Bundle the SDK from this checkout. Only the presentation and capture adapters below are Android-specific.
import { cp, mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = path => fileURLToPath(new URL(path, import.meta.url));
const web = here("../../web/packages/web/");
const { build } = createRequire(here("../../web/package.json"))("esbuild");
const output = join(process.argv[2] ?? here("../wink/build/generated/winkAssets/"), "dev.trywink");
const bridge = here("./");
const nativeImport = 'import { android } from "@android/native.mjs";\n';

// Fail at build time if a shared module no longer has the hook the adapter depends on.
function substitute(source, expected, replacement) {
  const pieces = source.split(expected);
  if (pieces.length !== 2) throw Error("Review the Android adapter for " + expected);
  return pieces.join(replacement);
}

const adapters = {
  "send.js": source =>
    nativeImport +
    substitute(
      source,
      'device: { model: "web", system: navigator.userAgent.slice(0, 160), locale: navigator.language },',
      "device: android.device,",
    ),
  "record.js": source =>
    substitute(source, "if (canRecordScreen) await recordShared(job);\n    else await recordAsPage(job);", "await recordShared(job);"),
  "voice.js": source =>
    nativeImport + substitute(source, "micOK = !!(window.isSecureContext", "micOK = !!(android.microphone && window.isSecureContext"),
  "capture.js": source => source + "\nexport { placeCapture };",
  "channel.mjs": source =>
    substitute(
      source,
      'const browserName = () => (/iPhone|iPad|Android|Macintosh|Windows|Linux/.exec(navigator.userAgent)?.[0] || "Browser") + " · Web";',
      'const browserName = () => "Android";',
    ),
};

const plugin = {
  name: "wink-android",
  setup(builder) {
    builder.onResolve({ filter: /^\.\/(capture|record-screen|visibility)\.js$/ }, ({ path, resolveDir }) => {
      if (resolveDir === join(web, "src")) return { path: join(bridge, path.replace(/\.js$/, ".mjs")) };
    });
    builder.onLoad({ filter: /\/(send|record|voice|capture)\.js$|\/channel\.mjs$/ }, async ({ path }) => {
      if (!path.startsWith(web)) return;
      return { contents: adapters[basename(path)]((await readFile(path, "utf8")).replaceAll("\r\n", "\n")), loader: "js" };
    });
  },
};

await mkdir(output, { recursive: true });
const shared = { bundle: true, minify: true, platform: "browser", plugins: [plugin] };
await build({
  ...shared,
  entryPoints: [join(bridge, "start.mjs")],
  alias: { "@wink": join(web, "src"), "@android": bridge },
  format: "iife",
  outfile: join(output, "android.js"),
});
await build({
  ...shared,
  entryPoints: [join(web, "transport/channel.mjs")],
  define: { WINK_CLASSIC: "true" },
  format: "esm",
  outfile: join(output, "wink-sealed.mjs"),
});
await cp(join(bridge, "index.html"), join(output, "index.html"));
for (const path of [
  "fonts/Inter-Regular.woff2",
  "fonts/Inter-Medium.woff2",
  "fonts/Inter-SemiBold.woff2",
  "fonts/SpaceGrotesk-Bold.woff2",
  "fonts/LICENSE-Inter.txt",
  "fonts/LICENSE-SpaceGrotesk.txt",
  "transport/generated/pack-worker.mjs",
  "transport/generated/wink_transfer.wasm",
  "transport/generated/LICENSE",
  "transport/generated/THIRD_PARTY_NOTICES.md",
  "THIRD-PARTY-NOTICES.md",
]) {
  const target = join(output, path);
  await mkdir(dirname(target), { recursive: true });
  await cp(join(web, path), target);
}
