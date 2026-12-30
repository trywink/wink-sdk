#!/usr/bin/env node
// The freeze of docs/vectors/sealed-1/ (docs/SEALED-FORMAT.md#test-vectors), with nothing to install:
// `node frozen.mjs [dir]`.
//
// SHA256SUMS says what the seven files are, and FROZEN says what SHA256SUMS is. Rewriting a vector and its sum
// together is then not enough: this line would have to change too, and it does not: suite 1 is frozen.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FROZEN = 'b2a78f1bb22d08818e66ba33f9dac8cd7295ac67d2dfa7a50a3f1ab3191c13ba';

const NAMES = ['envelopes', 'files', 'keys', 'pairing', 'primitives', 'readers', 'refusals'].map((n) => `${n}.json`);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// What is not as it was frozen: an empty list when everything is.
export function thawed(dir) {
  const sums = readFileSync(join(dir, 'SHA256SUMS'));
  return [
    ...(sha256(sums) === FROZEN ? [] : ['SHA256SUMS']),
    ...(String(sums) === NAMES.map((n) => `${sha256(readFileSync(join(dir, n)))}  ${n}\n`).join('') ? [] : ['the files against SHA256SUMS']),
  ];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const changed = thawed(resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '../../docs/vectors/sealed-1')));
  for (const what of changed) console.error(`Not as frozen: ${what}. See docs/SEALED-FORMAT.md#test-vectors.`);
  if (!changed.length) console.log('The vectors are as they were frozen.');
  process.exit(changed.length ? 1 : 0);
}
