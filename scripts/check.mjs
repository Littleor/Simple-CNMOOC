import assert from 'node:assert/strict';
import { readFile, readdir, access } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = path => readFile(join(root, path), 'utf8');
const manifest = JSON.parse(await read('extension/manifest.json'));
const metadata = JSON.parse(await read('package.json'));
assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.name, 'Simple CNMOOC');
assert.equal(manifest.version, metadata.version);
assert.deepEqual(manifest.permissions, ['storage']);
assert.equal(metadata.license, 'MIT');
assert.equal(manifest.content_scripts.length, 1);
const content = manifest.content_scripts[0];
assert.deepEqual(content.matches, [
  'https://cnmooc.sjtu.cn/portal/session/unitNavigation/*.mooc*',
  'https://cnmooc.sjtu.cn/study/initplay/*.mooc*',
]);
assert.equal(content.run_at, 'document_start');
assert.equal(new Set(content.js).size, content.js.length);
const files = (await readdir(join(root, 'extension'))).filter(name => name.endsWith('.js'));
assert.deepEqual([...content.js].sort(), files.sort());
for (const name of content.js) {
  assert.match(name, /^[a-z-]+\.js$/);
  const source = await read(`extension/${name}`);
  new Script(source, { filename: name });
  assert.doesNotMatch(source, /\bconsole\.(?:log|debug|info)\s*\(/, 'Do not ship debug output');
}
for (const file of ['README.md', 'PRIVACY.md', 'CONTRIBUTING.md', 'SECURITY.md', 'CODE_OF_CONDUCT.md', 'LICENSE']) {
  const text = await read(file);
  assert.ok(text.endsWith('\n'), `${file}: missing final newline`);
  assert.doesNotMatch(text, /(?:\/Users\/|\/home\/)[^\s]+|[A-Za-z]:\\Users\\/i, `${file}: personal path`);
  for (const match of text.matchAll(/\]\(([^)]+)\)/g)) {
    const target = match[1].split('#')[0];
    if (!target || /^(?:https?:|mailto:)/i.test(target)) continue;
    const absolute = resolve(root, dirname(file), target);
    assert.ok(absolute.startsWith(root), `${file}: link outside repository`);
    await access(absolute);
  }
}
console.log(`Project checks passed (${content.js.length} extension scripts).`);
