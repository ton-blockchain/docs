import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { openapiInputs } from '../../src/lib/openapi-inputs.mjs';

function fixture(t) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'openapi-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const root = path.join(cwd, 'content/api');
  for (const [id, file] of Object.entries(openapiInputs)) {
    mkdirSync(path.join(root, id), { recursive: true });
    copyFileSync(file, path.join(root, path.basename(file)));
    const marker = `API_${id.toUpperCase()}_ENDPOINTS`;
    writeFileSync(
      path.join(root, id, 'overview.mdx'),
      `Intro\n{/* BEGIN_AUTO_GENERATED: ${marker} */}\n{/* END_AUTO_GENERATED: ${marker} */}\nAfter\n`,
    );
  }
  function run(...args) {
    const script = path.join(import.meta.dirname, 'generate-openapi-pages.mjs');
    return spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' });
  }
  return { root, run };
}

test('generation preserves prose and unchanged pages, and checks never write', (t) => {
  const { root, run } = fixture(t);
  const overview = path.join(root, 'v2/overview.mdx');
  const get = path.join(root, 'v2/accounts/get-address-information.mdx');
  const post = path.join(root, 'v2/rpc/get-address-information.mdx');
  const obsolete = path.join(root, 'v2/old.mdx');
  const guide = path.join(root, 'v2/guide.mdx');
  writeFileSync(guide, 'Handwritten');
  const generated = run();
  assert.equal(generated.status, 0, generated.stderr);
  const content = readFileSync(overview, 'utf8');
  assert.match(content, /^Intro\n/);
  assert.match(content, /\nAfter\n$/);
  assert.match(content, /### Accounts[\s\S]+### Transactions[\s\S]+### Blocks/);
  assert.ok(
    content.includes(
      'get-address-information)<br />[`POST /getAddressInformation`](/api/v2/rpc/get-address-information)',
    ),
  );
  const v3 = readFileSync(path.join(root, 'v3/overview.mdx'), 'utf8');
  assert.match(v3, /GET \/decode.*<br \/>.*POST \/decode.*\| Decode opcodes and bodies +\|/);
  const hooks = readFileSync(path.join(root, 'webhooks/overview.mdx'), 'utf8');
  assert.doesNotMatch(hooks, /###|<br|subscriptionDelivery/);
  assert.match(hooks, /POST \/subscriptions`.*\n.*GET \/subscriptions`/);
  const modified = statSync(get).mtimeMs;
  assert.equal(run().stdout, '');
  assert.equal(statSync(get).mtimeMs, modified);
  assert.equal(run('--check').status, 0);

  copyFileSync(get, obsolete);
  rmSync(post);
  writeFileSync(get, readFileSync(get, 'utf8') + 'stale');
  writeFileSync(overview, content.replace('### Accounts', '### Old'));
  const checked = run('--check');
  assert.equal(checked.status, 1);
  assert.match(checked.stderr, /Missing: .*rpc.*get-address-information/);
  assert.match(checked.stderr, /Outdated: .*accounts.*get-address-information/);
  assert.match(checked.stderr, /Outdated: .*overview/);
  assert.match(checked.stderr, /Obsolete: .*old.mdx/);
  assert.match(checked.stderr, /npm run gen:mdx-for-openapi/);
  assert.doesNotMatch(checked.stderr, /guide.mdx/);
  assert.equal(existsSync(post), false);
  assert.ok(readFileSync(get, 'utf8').endsWith('stale'));
  assert.ok(readFileSync(overview, 'utf8').includes('### Old'));
  assert.equal(run().status, 1);
  assert.equal(readFileSync(overview, 'utf8'), content);
  assert.ok(existsSync(obsolete));
  assert.equal(readFileSync(guide, 'utf8'), 'Handwritten');
});

test('missing, reversed, or repeated markers prevent all writes', (t) => {
  const { root, run } = fixture(t);
  const overview = path.join(root, 'webhooks/overview.mdx');
  const [, start, end] = readFileSync(overview, 'utf8').split('\n');
  for (const block of [[start], [end, start], [start, end, start, end]]) {
    writeFileSync(overview, block.join('\n'));
    const result = run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Expected one ordered API_WEBHOOKS_ENDPOINTS/);
    assert.ok(!existsSync(path.join(root, 'v2/accounts')));
  }
});

test('colliding reference filenames fail before any writes', (t) => {
  const { root, run } = fixture(t);
  const file = path.join(root, 'v2.json');
  const spec = JSON.parse(readFileSync(file, 'utf8'));
  spec.paths['/api/v2/another'] = spec.paths['/api/v2/getAddressInformation'];
  writeFileSync(file, JSON.stringify(spec));
  const result = run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Duplicate destination/);
  assert.ok(!existsSync(path.join(root, 'v2/accounts')));
});
