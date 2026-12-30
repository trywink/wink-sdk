#!/usr/bin/env node
// The examples of linking with six digits, docs/vectors/link-3.json (docs/SEALED-FORMAT.md#the-six-digits), with nothing
// to install.
//
//   node scripts/link-vectors.mjs             every value of the file follows from its keys, nonces and texts
//   node scripts/link-vectors.mjs generate    writes the values that follow from them; a second run writes the same bytes
//
// It imports nothing of the SDK: only Node's own cryptography, read from the document.

import { createCipheriv, createECDH, createHash, hkdfSync } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const file = fileURLToPath(new URL('../docs/vectors/link-3.json', import.meta.url));
const raw = (text) => Buffer.from(text, 'base64');
const sha256 = (...parts) => createHash('sha256').update(Buffer.concat(parts.map((p) => Buffer.from(p)))).digest();
const lp = (value) => {
  const bytes = Buffer.from(value), length = Buffer.alloc(2);
  length.writeUInt16BE(bytes.length);
  return Buffer.concat([length, bytes]);
};
const transcript = (v) => sha256('Wink Link v3\0', ...[v.origin, v.code, v.name, raw(v.host.publicKey), raw(v.host.nonce), raw(v.device.publicKey), raw(v.device.nonce)].map(lp));
const digest = (t) => sha256('Wink Link v3 number\0', t);
const number = (t) => String(digest(t).readUIntBE(0, 6) % 100_000_000).padStart(8, '0');

/** What some examples are there for. */
const holds = {
  'high-bit': (t) => digest(t)[0] >= 0x80,
  'zeros-in-front': (t) => number(t).startsWith('00'),
};

function derived(v) {
  const party = ({ privateKey, nonce }) => {
    const pair = createECDH('secp384r1');
    pair.setPrivateKey(raw(privateKey));
    return { privateKey, publicKey: pair.getPublicKey('base64'), nonce };
  };
  const link = { ...v, host: party(v.host), device: party(v.device) };
  while (holds[v.id] && !holds[v.id](transcript(link))) link.device.nonce = sha256(raw(link.device.nonce)).toString('base64');
  const t = transcript(link), shown = number(t);
  const secret = createECDH('secp384r1');
  secret.setPrivateKey(raw(v.host.privateKey));
  const key = Buffer.from(hkdfSync('sha256', secret.computeSecret(raw(link.device.publicKey)), t, 'Wink Link v3 box', 32));
  const nonce = raw(v.box).subarray(0, 12), seal = createCipheriv('aes-256-gcm', key, nonce);
  return Object.assign(link, {
    commitment: sha256('Wink Link v3 commit\0', raw(link.host.publicKey), raw(link.host.nonce)).toString('base64'),
    transcript: t.toString('base64'),
    number: shown,
    shown: shown.match(/../g).join(' '),
    key: key.toString('base64'),
    box: Buffer.concat([nonce, seal.update(v.reference), seal.final(), seal.getAuthTag()]).toString('base64'),
  });
}

const written = readFileSync(file, 'utf8'), all = JSON.parse(written);
all.links = all.links.map(derived);
all.changes = all.changes.map(({ number: _, ...change }) => ({ ...change, number: number(transcript({ ...all.links[0], ...change })) }));
const text = JSON.stringify(all, null, 2) + '\n';
if (process.argv[2] === 'generate') writeFileSync(file, text);
else if (text !== written) {
  console.error('docs/vectors/link-3.json: a value does not follow from the others');
  process.exitCode = 1;
} else console.log(`docs/vectors/link-3.json: ${all.links.length} links and ${all.changes.length} changes, as they should be`);
