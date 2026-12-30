import { cp, mkdir, realpath, rm } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "./build.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const source = join(root, "unity");
if (process.argv.length !== 3) throw Error("Pass a new package directory outside the Unity source folder.");
const requested = resolve(process.argv[2]);
const output = join(await realpath(dirname(requested)), basename(requested));
const inside = relative(source, output);
if (inside !== ".." && !inside.startsWith(".." + sep)) throw Error("Choose a directory outside the Unity source folder.");

await mkdir(output);
try {
  for (const name of ["Runtime", "Plugins", "Fonts", "README.md", "LICENSE.md", "package.json"]) {
    await cp(join(source, name), join(output, name), { recursive: true });
    await cp(join(source, name + ".meta"), join(output, name + ".meta"));
  }
  await cp(join(source, "Samples~"), join(output, "Samples~"), { recursive: true });
  const plugin = join(output, "Plugins/WebGL/WinkUnityClient.jspre");
  await build(root, plugin);
  await cp(new URL("WinkUnityClient.jspre.meta", import.meta.url), plugin + ".meta");

  // Use the web SDK's pinned lossless worker and notices, including on clean checkouts.
  await import("../../../web/packages/web/build-worker.mjs");
  const assets = join(output, "Generated~/WebGL");
  await mkdir(assets, { recursive: true });
  for (const name of ["pack-worker.mjs", "wink_transfer.wasm", "LICENSE", "THIRD_PARTY_NOTICES.md"])
    await cp(join(root, "web/packages/web/transport/generated", name), join(assets, name));
  console.log(join(output, "package.json"));
} catch (error) {
  await rm(output, { recursive: true, force: true });
  throw error;
}
