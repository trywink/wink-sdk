// wink.js as it ships, and for the tests: with the page's `__testTransport` in place of its own transport, and a look at
// the overlay's state (inside.js).
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { overlay } from "../build.mjs";

const own = "const t = c.transport?.(ch) || NOWHERE;";
let replaced = false;
const forTests = {
  name: "for-tests",
  setup({ onLoad }) {
    onLoad({ filter: /[/\\]src[/\\][\w-]+\.js$/ }, async ({ path }) => {
      let contents = await readFile(path, "utf8");
      if (contents.includes(own)) {
        contents = contents.replace(own, "const t = window.__testTransport(ch);");
        replaced = true;
      }
      return { contents, loader: "js" };
    });
  },
};

const made = async options => (await build({ ...overlay, ...options, write: false })).outputFiles[0].text;
export const shipped = await made();
export const source = await made({ entryPoints: [fileURLToPath(new URL("inside.js", import.meta.url))], plugins: [forTests] });
if (!replaced) throw Error("test/source.mjs: src/ no longer has " + own);
