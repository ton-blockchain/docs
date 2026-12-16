import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { parseEnv } from 'node:util';

function fixture(t, stream = 'transactions') {
  const cwd = mkdtempSync(join(tmpdir(), 'webhook-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const config = [
    'TONCENTER_API_KEY=fixture-key',
    'WEBHOOK_URL=https://example.com/ton',
    'ADDRESS=fixture-account',
    'EVENT_TYPE=' + stream,
    'JETTON_MASTER=fixture-master',
  ].join('\n');
  writeFileSync(join(cwd, '.env'), config);
  function run(scenario, code = 0) {
    const child = spawnSync(process.execPath, [import.meta.filename, scenario], {
      cwd,
      encoding: 'utf8',
      timeout: 15000,
      env: { PATH: process.env.PATH },
    });
    const output = child.stdout + child.stderr;
    assert.doesNotMatch(output, /fixture-key|whsec_/);
    assert.equal(child.status, code, output);
    return output;
  }
  return { cwd, run };
}

// Run the unchanged example in a fresh process. Only management calls are simulated.
if (process.argv[2]) {
  const scenario = process.argv[2];
  const listen = Server.prototype.listen;
  let server;
  Server.prototype.listen = function (port, host) {
    server = this;
    return listen.call(this, 0, host);
  };
  const send = globalThis.fetch;
  const config = parseEnv(readFileSync('.env', 'utf8'));
  const stream = config.EVENT_TYPE;
  const key = Buffer.alloc(32, 7);
  const subscription = {
    id: 'fixture',
    network: 'testnet',
    event_type: stream,
    url: config.WEBHOOK_URL,
    status: scenario === 'active' ? 'active' : 'paused',
    suspended: false,
  };
  const calls = [];
  const data = { network: 'testnet', stream, subscription_id: subscription.id };
  async function deliver(message, options = {}) {
    const body = JSON.stringify(message) + '\n';
    const time = String(Math.floor(Date.now() / 1000) + (options.skew ?? 0));
    const signature = createHmac('sha256', options.key ?? key)
      .update('msg.' + time + '.' + body)
      .digest('base64');
    const response = await send('http://127.0.0.1:' + server.address().port + '/ton', {
      method: 'POST',
      headers: {
        'webhook-id': 'msg',
        'webhook-timestamp': time,
        'webhook-signature': 'v2,unknown v1,invalid v1,' + signature,
      },
      body: options.tamper ? body.trimEnd() : body,
    });
    return response.status;
  }

  globalThis.fetch = async (url, init) => {
    assert.equal(init.headers['X-API-Key'], 'fixture-key');
    const path = new URL(url).pathname.replace('/api/webhooks/v1/subscriptions', '');
    calls.push(path);
    if (!path) {
      const body = JSON.parse(init.body);
      assert.equal(body.start_mc_seqno, 'latest');
      assert.equal(body.event_type, stream);
      assert.deepEqual(
        body.filters,
        stream === 'transactions'
          ? undefined
          : { direction: 'incoming', jetton_masters: ['fixture-master'] },
      );
      const state = parseEnv(readFileSync('.env.webhooks', 'utf8'));
      assert.equal(init.headers['Idempotency-Key'], state.KEY);
      if (scenario === 'interrupted') {
        writeFileSync('retry', state.KEY);
        throw new Error('Lost creation response');
      }
      if (scenario === 'retry') assert.equal(state.KEY, readFileSync('retry', 'utf8'));
      return Response.json(
        { subscription, secret: 'whsec_' + key.toString('base64') },
        { status: 201 },
      );
    }
    if (path === '/fixture/test') {
      assert.equal(subscription.status, 'paused');
      const status = await deliver({ type: 'webhook.test', data });
      assert.equal(status, 204);
      return Response.json({
        webhook_id: scenario === 'mismatch' ? 'other' : 'msg',
        result: scenario === 'failed' ? 'unknown' : 'succeeded',
        http_status: status,
      });
    }
    if (path === '/fixture/resume') subscription.status = 'active';
    if (path === '/fixture/pause') subscription.status = 'paused';
    return Response.json(subscription);
  };

  await import('../../snippets/webhooks.mjs');
  if (process.exitCode) {
    assert.ok(!calls.includes('/fixture/resume'));
  } else {
    const restart = ['restart', 'active'].includes(scenario);
    assert.deepEqual(
      calls,
      scenario === 'active'
        ? ['/fixture']
        : [restart ? '/fixture' : '', '/fixture/test', '/fixture/resume'],
    );
    const db = new DatabaseSync('events.sqlite');
    const count = () => db.prepare('SELECT count(*) AS n FROM events').get().n;
    assert.equal(count(), restart ? 1 : 0);
    const batch = (...ids) => ({
      type: 'events.batch',
      data: { ...data, events: ids.map((id) => ({ id })) },
    });
    assert.equal(await deliver(batch('a')), 204);
    assert.equal(await deliver(batch('a')), 204);
    assert.equal(await deliver(batch('b'), { tamper: true }), 400);
    assert.equal(await deliver(batch('b'), { key: randomBytes(32) }), 400);
    assert.equal(await deliver(batch('b'), { skew: -400 }), 400);
    assert.equal(await deliver(batch('b'), { skew: 400 }), 400);
    assert.equal(await deliver(batch('')), 400);
    assert.equal(
      await deliver({ type: 'webhook.test', data: { ...data, network: 'mainnet' } }),
      403,
    );
    assert.equal(await deliver(batch('x'.repeat(4 * 1024 * 1024))), 413);
    db.exec(
      "CREATE TRIGGER fail BEFORE INSERT ON events WHEN NEW.id = 'bad' BEGIN SELECT RAISE(FAIL, 'fail'); END",
    );
    assert.equal(await deliver(batch('b', 'bad')), 503);
    db.exec('DROP TRIGGER fail');
    assert.equal(count(), 1);
    db.close();
    process.kill(process.pid, 'SIGINT');
  }
} else {
  for (const stream of ['transactions', 'jetton_transfers']) {
    test(stream + ' verifies, commits, deduplicates, pauses and reconnects', (t) => {
      const { run, cwd } = fixture(t, stream);
      assert.match(run('first'), /New events: 1. Duplicates: 0/);
      if (process.platform !== 'win32')
        assert.equal(statSync(join(cwd, '.env.webhooks')).mode & 0o077, 0);
      assert.match(run('restart'), /Delivery paused/);
      assert.match(run('active'), /Reconnected/);
    });
  }

  test('failed or unrelated diagnostics prevent resume', (t) => {
    const { run } = fixture(t);
    assert.match(run('failed', 1), /Test failed/);
    assert.match(run('mismatch', 1), /Test failed/);
  });

  test('creation retries reuse the original key within the replay window', (t) => {
    const { run } = fixture(t);
    assert.match(run('interrupted', 1), /Lost creation response/);
    assert.match(run('retry'), /Delivery active/);
  });

  test('expired retries and changed configurations stop before creation', (t) => {
    const { run, cwd } = fixture(t);
    run('interrupted', 1);
    const { HASH, KEY } = parseEnv(readFileSync(join(cwd, '.env.webhooks'), 'utf8'));
    writeFileSync(join(cwd, '.env.webhooks'), `HASH=${HASH}\nKEY=${KEY}\nSTART=0\n`);
    assert.match(run('expired', 1), /Creation outcome unknown/);
    writeFileSync(join(cwd, '.env.webhooks'), 'HASH=other');
    assert.match(run('changed', 1), /Restore the original/);
  });
}
