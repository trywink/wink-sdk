// Build against this checkout. Only the plugin source is copied into the game.
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeMarks } from "./mark.mjs";
import { overlay } from "../../web/packages/web/build.mjs";
import { tagFolder } from "../../web/packages/web/tag-folder.mjs";

const { build } = createRequire(new URL("../../web/package.json", import.meta.url))("esbuild");
const source = fileURLToPath(new URL("../../web/packages/web/", import.meta.url));
const output = fileURLToPath(new URL("../Generated/", import.meta.url));
const stage = await mkdtemp(join(tmpdir(), "wink-unreal-"));
const capture = fileURLToPath(new URL("capture.mjs", import.meta.url));

try {
  // A failed update must not launch stale assets. The node path is the last file written.
  await rm(join(output, "node"), { force: true });
  let hooked = false;
  for (const name of ["fonts", "transport/generated", "wink-sealed.mjs", "THIRD-PARTY-NOTICES.md"]) {
    await cp(join(source, name), join(stage, name), { recursive: true });
  }
  await build({
    ...overlay,
    entryPoints: [fileURLToPath(new URL("entry.mjs", import.meta.url))],
    outfile: join(stage, "wink.js"),
    plugins: [
      {
        name: "unreal-frame",
        setup(build) {
          // Only the picker's capture differs. Keep the web draft, preview, recording and transport implementations.
          build.onResolve({ filter: /^\.\/capture\.js$/ }, args => {
            if (args.importer !== join(source, "src/zone.js")) return;
            hooked = true;
            return { path: capture };
          });
        },
      },
    ],
  });
  if (!hooked) throw Error("The Unreal capture adapter does not match this web SDK.");
  await mkdir(output, { recursive: true });
  await tagFolder(stage, join(output, "wink"));
  await cp(join(stage, "THIRD-PARTY-NOTICES.md"), join(output, "wink/THIRD-PARTY-NOTICES.md"));
  await makeMarks(output);
  await writeFile(join(output, "node"), process.execPath);
} finally {
  await rm(stage, { recursive: true, force: true });
}
