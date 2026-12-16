import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createOpenAPI } from 'fumadocs-openapi/server';
import { openapiInputs, pageOptions } from '../../src/lib/openapi-inputs.mjs';
import { openAPIMarkdown } from '../../src/lib/openapi-markdown.ts';

for (const [id, file] of Object.entries(openapiInputs)) {
  test(`${id} exports each operation with its referenced models and a short summary`, async () => {
    const api = createOpenAPI({ input: { [id]: file } });
    const { files } = await api.staticSource({ ...pageOptions(id), baseDir: `api/${id}` });
    assert.ok(files.length);
    for (const page of files) {
      const path = page.path.replaceAll('\\', '/');
      const { operations, webhooks } = page.data.getOpenAPIPageProps();
      const doc = page.data.getSchema().bundled;
      const { method, path: endpoint, name } = (operations ?? webhooks)[0];
      const key = name ? 'webhooks' : 'paths';
      const route = name ?? endpoint;
      const operation = doc[key][route][method];
      const { text, spec } = await openAPIMarkdown(path, false);
      const short = await openAPIMarkdown(path, true);
      assert.equal(short.spec, undefined);
      assert.ok(text.startsWith(short.text));
      assert.ok(text.includes(method.toUpperCase() + ' ' + (name ? '<WEBHOOK_URL>' : route)));
      assert.ok(text.includes(operation.description));
      assert.deepEqual(Object.keys(spec[key]), [route]);
      assert.deepEqual(spec[key][route][method], operation);
      assert.deepEqual(spec[key][route].parameters, doc[key][route].parameters);
      const security = operation.security ?? doc.security ?? [];
      for (const requirement of security) {
        for (const scheme of Object.keys(requirement)) {
          assert.deepEqual(
            spec.components.securitySchemes[scheme],
            doc.components.securitySchemes[scheme],
          );
        }
      }
      if (name) {
        assert.deepEqual(operation.security, []);
        assert.ok(!text.includes('X-API-Key'));
        assert.ok(!spec.servers);
      }
      const json = JSON.stringify(spec);
      for (const [, ref] of json.matchAll(/"\$ref":"([^"]+)"/g)) {
        assert.ok(ref.startsWith('#/'), ref);
        const keys = ref
          .slice(2)
          .split('/')
          .map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'));
        const value = keys.reduce((obj, k) => obj[k], spec);
        assert.ok(value, ref);
        assert.deepEqual(
          value,
          keys.reduce((obj, k) => obj[k], doc),
        );
      }
    }
  });
}

test('the public catalog covers both networks and links to the hosted descriptions', () => {
  const { linkset } = JSON.parse(readFileSync('public/.well-known/api-catalog', 'utf8'));
  assert.equal(new Set(linkset.map(({ anchor }) => anchor)).size, linkset.length);
  for (const host of ['toncenter.com', 'testnet.toncenter.com']) {
    for (const [id, endpoint, type] of [
      ['v2', 'openapi.json', 'application/json'],
      ['v3', 'doc.json', 'application/json'],
      ['emulate', 'doc.json', 'application/json'],
      ['webhooks', 'openapi.yaml', 'application/yaml'],
    ]) {
      const base = `https://${host}/api/${id}`;
      const anchor = ['v2', 'v3'].includes(id) ? base : base + '/v1';
      const entry = linkset.find((item) => item.anchor === anchor);
      assert.deepEqual(entry['service-desc'], [{ href: base + '/' + endpoint, type }]);
      assert.deepEqual(entry['service-doc'], [
        { href: `https://docs.ton.org/api/${id}/overview`, type: 'text/html' },
      ]);
    }
  }
});
