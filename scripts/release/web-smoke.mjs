// Copied into a clean consumer directory. No source workspace or npm links.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { wink as nextWink, winkPages } from '@trywink/next';
import wink from '@trywink/vite';

const root = process.cwd();
const version = process.argv[2];
const { createServer: viteServer, build } = await import(
  createRequire(join(root, '../build/package.json')).resolve('vite')
);
// Vite loads the config of a project without "type": "module" with require.
assert.equal(createRequire(join(root, 'package.json'))('@trywink/vite').default, wink);
const runtime = ['wink.js', 'wink-sealed.mjs', 'fonts/Inter-Regular.woff2',
  'transport/generated/pack-worker.mjs', 'transport/generated/wink_transfer.wasm',
  'transport/generated/LICENSE', 'transport/generated/THIRD_PARTY_NOTICES.md'];
for (const name of ['web', 'next', 'vite']) {
  const pkg = join(root, 'node_modules/@trywink', name);
  const manifest = JSON.parse(await readFile(join(pkg, 'package.json')));
  assert.equal(manifest.version, version);
  assert.deepEqual(Object.keys(manifest.dependencies ?? {}), []);
  assert(manifest.description && manifest.keywords.length && manifest.repository.directory.endsWith('/' + name));
  // `main` and `types` are for a TypeScript project that resolves modules as Node 10 did, which does not read `exports`.
  for (const file of [manifest.exports['.'].types, manifest.types, manifest.main]) await readFile(join(pkg, file));
  const links = [...(await readFile(join(pkg, 'README.md'), 'utf8')).matchAll(/\]\(([^)]+)\)/g)].map(([, link]) => link);
  assert(links.length && links.every(link => /^(#|https:|mailto:)/.test(link)), 'its README links work on npm');
  if (name === 'web') {
    assert.deepEqual(Object.keys(manifest.exports).sort(), ['.', './wink-sealed.mjs', './wink.js']);
    assert((await readFile(join(pkg, 'wink-sealed.mjs'), 'utf8')).includes(`?client=web/${version}"`), 'it says its version');
  }
  for (const file of runtime) {
    const expected = await readFile(join(root, '../payload', file));
    assert(expected.length);
    assert.deepEqual(await readFile(join(pkg, name === 'web' ? '' : 'runtime', file)), expected);
  }
}
// The folder of a script tag: the same files, with names and letters that any file server gives as they are.
const folder = join(root, '../script/wink'), inFolder = name => readFile(join(folder, name));
for (const file of runtime.filter(f => !/^wink\.js$|sealed/.test(f)))
  assert.deepEqual(await inFolder(file.replace(/\.mjs$/, '.js')), await readFile(join(root, '../payload', file)));
const tagged = await inFolder('wink.js');
assert(tagged.every(byte => byte < 128), 'wink.js in ASCII');
assert.match(tagged.toString(), /"wink-sealed\.js"[^]*;window\.Wink\.fromTag\("https:\/\/cloud\.trywink\.dev"\);\n$/);
assert(!tagged.includes('wink-sealed.mjs') && (await inFolder('wink-sealed.js')).includes('generated/pack-worker.js'));
await inFolder('LICENSE.md');
const cloud = 'https://cloud.example';
process.env.WINK_CLOUD_URL = cloud;
process.env.NODE_ENV = 'development';
const scriptPath = '/__wink/wink.js';
const web = join(root, 'node_modules/@trywink/web');
assert.equal(import.meta.resolve('@trywink/web'), pathToFileURL(join(web, 'index.mjs')).href);
await assert.rejects(readFile(join(web, 'dev-server.mjs')), {code:'ENOENT'});
async function checkRuntime(load) {
  const scriptResponse = await load('wink.js');
  assert.equal(scriptResponse.status, 200);
  const start = /;window\.Wink\.start\((\{.*\})\);\n$/.exec(await scriptResponse.text());
  assert(start, 'the served script starts Wink');
  const {project, ...config} = JSON.parse(start[1]);
  assert.deepEqual(config, {cloud});
  assert.match(project, /^[0-9a-f]{16}$/);
  for (const file of runtime.filter(f => /\.(woff2|wasm|mjs)$/.test(f))) {
    const response = await load(file);
    assert.equal(response.status, 200, file);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), await readFile(join(web, file)));
  }
}

await writeFile('index.html', '<!doctype html><html><head></head><body></body></html>');
await writeFile('vite.config.mjs', "import wink from '@trywink/vite'; export default { plugins: [wink()] };");
const vite = await viteServer({root, server:{host:'127.0.0.1', port:0, watch:null}, optimizeDeps:{noDiscovery:true}});
try {
  await vite.listen();
  const base = 'http://127.0.0.1:' + vite.httpServer.address().port;
  const html = await (await fetch(base)).text();
  assert.equal(html.split(scriptPath).length, 2);
  await checkRuntime(file => fetch(base + '/__wink/' + file));
} finally { await vite.close(); }
// Next is supplied by the app. Exercise the published route handlers directly.
const get = nextWink({cloud});
await checkRuntime(file => get(new Request('https://app.example/api/wink/' + file)));
const next = createServer(winkPages()).listen(0, '127.0.0.1');
await once(next, 'listening');
try {
  const base = 'http://127.0.0.1:' + next.address().port;
  await checkRuntime(file => fetch(base + '/api/wink/' + file));
} finally { next.close(); await once(next, 'close'); }
process.env.NODE_ENV = 'production';
await build({root});
assert(!(await readFile('dist/index.html', 'utf8')).includes(scriptPath));
console.log('Verified offline installation, packaged files, the folder for a script tag, Vite serve/build and Next adapter.');
