import assert from 'node:assert/strict';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tagFolder } from '../../web/packages/web/tag-folder.mjs';

const [version, tmp] = process.argv.slice(2);
const root = fileURLToPath(new URL('../../', import.meta.url));
const source = join(root, 'web/packages');
const build = join(tmp, 'build/packages/web');
const sdk = join(source, 'web');
const payload = join(tmp, 'payload');
const copy = (from, to, file) => cp(join(from, file), join(to, file), { recursive: true });

for (const file of ['THIRD-PARTY-NOTICES.md', 'fonts'])
  await copy(sdk, payload, file);
await copy(build, payload, 'wink.js');
await copy(build, payload, 'wink-sealed.mjs');
await copy(build, payload, 'transport/generated');

// For a site with neither Vite nor Next.js: one folder and one <script> tag.
await tagFolder(payload, join(tmp, 'script/wink'));
await copy(root, join(tmp, 'script/wink'), 'LICENSE.md');
await copy(sdk, join(tmp, 'script/wink'), 'THIRD-PARTY-NOTICES.md');

const repository = 'https://github.com/trywink/wink-sdk';

// Its README on npm: links that also work out of the repository, and nothing about testing the SDK.
async function readme(from, to, folder) {
  const text = (await readFile(join(from, 'README.md'), 'utf8')).split('\n## SDK tests\n')[0].trimEnd();
  const linked = text.replace(/\]\((?!https?:|#)([^)]+)\)/g, (_, link) => `](${new URL(link, `${repository}/blob/${version}/${folder}/`)})`);
  await writeFile(join(to, 'README.md'), linked + '\n');
}

async function rewrite(from, to, before, after) {
  const script = await readFile(join(from, 'index.mjs'), 'utf8');
  assert.equal(script.split(before).length, 2, 'expected a single SDK runtime import');
  await writeFile(join(to, 'index.mjs'), script.replace(before, after));
}

for (const name of ['web', 'next', 'vite']) {
  const dir = join(tmp, name);
  const pkg = join(source, name);
  const { name: packageName, exports: entry, ...metadata } = JSON.parse(await readFile(join(pkg, 'package.json')));
  const folder = 'web/packages/' + name;
  const manifest = {
    name: packageName, version, description: metadata.description, keywords: metadata.keywords,
    homepage: 'https://trywink.dev', bugs: repository + '/issues', repository: { type: 'git', url: `git+${repository}.git`, directory: folder },
    type: 'module', main: 'index.mjs', types: metadata.types, exports: entry,
    license: 'SEE LICENSE IN LICENSE.md', publishConfig: { access: 'public' },
  };
  await mkdir(dir);
  await copy(root, dir, 'LICENSE.md');
  await readme(pkg, dir, folder);
  // Ship the matching runtime inside each adapter so one tarball works offline
  // and npm never tries to resolve a sibling package from the registry.
  const runtime = name === 'web' ? dir : join(dir, 'runtime');
  await cp(payload, runtime, {recursive: true});
  if (name === 'web') {
    await copy(sdk, dir, 'index.d.ts');
    await rewrite(pkg, dir, './transport/channel.mjs', './wink-sealed.mjs');
    delete entry['.'].development;
    manifest.sideEffects = true;
  } else {
    await copy(sdk, runtime, 'dev-server.mjs');
    await rewrite(pkg, dir, '../web/dev-server.mjs', './runtime/dev-server.mjs');
    await copy(pkg, dir, 'index.d.mts');
  }
  await writeFile(join(dir, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
}
