// The folder that a site copies to use Wink with one <script> tag. It is made of the same files as the adapters'
// (`payload`), for a file server that knows nothing: many do not know .mjs, so everything is .js, and some do not say
// the encoding, so wink.js has no letter outside ASCII.
import assert from "node:assert/strict";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { winkCloud } from "./dev-server.mjs";

export async function tagFolder(payload, to) {
  const generated = "transport/generated";
  await mkdir(to, { recursive: true });
  await cp(join(payload, "fonts"), join(to, "fonts"), { recursive: true });
  await cp(join(payload, generated), join(to, generated), { recursive: true });
  const renamed = async (from, name, before, after, times = 1) => {
    const script = await readFile(join(payload, from), "utf8");
    assert.equal(script.split(before).length, times + 1, `expected ${before} in ${from}, ${times} times`);
    return writeFile(
      join(to, name),
      script.replaceAll(before, () => after),
    );
  };
  await renamed("wink-sealed.mjs", "wink-sealed.js", "generated/pack-worker.mjs", "generated/pack-worker.js");
  await rm(join(to, generated, "pack-worker.mjs"));
  await cp(join(payload, generated, "pack-worker.mjs"), join(to, generated, "pack-worker.js"));
  await renamed("wink.js", "wink.js", '"wink-sealed.mjs"', '"wink-sealed.js"', 2);
  const ascii = (await readFile(join(to, "wink.js"), "utf8")).replace(
    /[^\x00-\x7f]/g,
    unit => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0"),
  );
  await writeFile(join(to, "wink.js"), `${ascii}\n;window.Wink.fromTag(${JSON.stringify(winkCloud)});\n`);
}
