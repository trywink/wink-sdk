// wink.js, the one file that a page loads, made of the modules in src/.
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const at = path => fileURLToPath(new URL(path, import.meta.url));
export const overlay = {
  entryPoints: [at("src/main.js")],
  bundle: true,
  format: "iife",
  platform: "browser",
  banner: { js: '/*! Wink for web pages. See LICENSE.md. */\n"use strict";' },
};
if (process.argv[1] === at("build.mjs")) await build({ ...overlay, outfile: at("wink.js") });
