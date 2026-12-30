import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export async function build(root, output) {
  const web = resolve(root, "web/packages/web");
  const esbuild = createRequire(join(web, "package.json"))("esbuild");
  const media = join(here, "media.mjs");
  const result = await esbuild.build({
    entryPoints: [join(here, "entry.mjs")],
    outfile: output,
    bundle: true,
    format: "iife",
    target: "es2022",
    minify: true,
    legalComments: "inline",
    metafile: true,
    define: { WINK_CLASSIC: "true" },
    plugins: [
      {
        name: "unity",
        setup(builder) {
          builder.onResolve({ filter: /^wink-web\// }, args => ({ path: join(web, args.path.slice(9)) }));
          builder.onResolve({ filter: /^\.\/media-recorder\.js$/ }, () => ({ path: join(web, "src/media-recorder.js") }));
          builder.onResolve({ filter: /^\.\/share\.js$/ }, args =>
            args.importer === join(web, "src/media-recorder.js") ? { path: media } : null,
          );
          builder.onLoad({ filter: /\/transport\/packing\.mjs$/ }, async args => {
            const text = await readFile(args.path, "utf8");
            const replaced = text.replace(
              /new URL\(\/\* @vite-ignore \*\/ "[^"]+pack-worker.mjs", import.meta.url\)/,
              'new URL("Wink/pack-worker.mjs",new URL(Module.streamingAssetsUrl.replace(/\\/?$/, "/"),document.baseURI))',
            );
            if (text === replaced) throw Error("Worker source changed");
            return { contents: replaced.replaceAll("import.meta.url", "document.baseURI"), loader: "js" };
          });
        },
      },
    ],
  });
  if (Object.keys(result.metafile.inputs).some(path => path.endsWith("/src/overlay.js"))) throw Error("Unexpected web overlay");
}
