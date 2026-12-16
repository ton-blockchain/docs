import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { parseEnv } from 'node:util';

const base = 'https://testnet.toncenter.com/api/webhooks/v1/subscriptions';
const stateFile = '.env.webhooks';
const config = parseEnv(readFileSync('.env', 'utf8'));
const maxBytes = Number(config.MAX_BYTES ?? 4 * 1024 * 1024);
const apiKey = process.env.TONCENTER_API_KEY || config.TONCENTER_API_KEY;
const stream = config.EVENT_TYPE || 'transactions';
const request = subscriptionRequest();
const db = new DatabaseSync('events.sqlite');
db.exec('CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL)');
const insert = db.prepare('INSERT INTO events VALUES (?, ?) ON CONFLICT(id) DO NOTHING');

let id, secret, diagnosticId;
const server = createServer(receive);
const startup = start();
let stopping = false;
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

try {
  await startup;
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
  server.close();
}

async function start() {
  server.listen(3000, '127.0.0.1');
  await once(server, 'listening');
  console.log('Listening on http://127.0.0.1:3000');

  const subscription = await getOrCreate();
  if (
    subscription.network !== 'testnet' ||
    subscription.event_type !== stream ||
    subscription.url !== request.url ||
    subscription.suspended
  ) {
    throw new Error('Check the subscription configuration and account access.');
  }
  if (subscription.status === 'active') {
    console.log('Reconnected to active delivery.');
    return;
  }
  if (subscription.status !== 'paused') throw new Error('Check subscription history and status.');

  const test = await manage('/test', { method: 'POST' });
  if (
    test.result !== 'succeeded' ||
    test.http_status !== 204 ||
    !diagnosticId ||
    test.webhook_id !== diagnosticId
  ) {
    throw new Error('Test failed. Check forwarding and the signing secret. Delivery stays paused.');
  }
  console.log('Test webhook verified.');
  if (stopping) return;
  const resumed = await manage('/resume', { method: 'POST' });
  if (resumed.status !== 'active' || resumed.suspended) throw new Error('Check delivery status.');
  console.log('Delivery active. Waiting for events.');
}

async function stop() {
  if (stopping) return;
  stopping = true;
  try {
    await startup;
    const paused = await manage('/pause', { method: 'POST' });
    if (paused.status !== 'paused') throw new Error();
    console.log('Delivery paused.');
  } catch {
    console.error('Pause unconfirmed. Check the subscription in TON Center.');
    process.exitCode = 1;
  } finally {
    server.close(() => {
      db.close();
      console.log('Receiver stopped.');
    });
  }
}

async function receive(req, res) {
  const reply = (status) => res.writeHead(status).end();
  if (req.method !== 'POST') return reply(405);
  if (!secret) return reply(503);

  let message;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > maxBytes) {
        res.setHeader('Connection', 'close');
        return reply(413);
      }
      chunks.push(chunk);
    }
    message = verifyWebhook(req.headers, Buffer.concat(chunks));
  } catch {
    return reply(400);
  }

  const data = message?.data;
  if (data?.network !== 'testnet' || data.subscription_id !== id || data.stream !== stream) {
    return reply(403);
  }
  if (message.type === 'webhook.test') {
    diagnosticId = req.headers['webhook-id'];
    return reply(204);
  }
  const events = data.events;
  if (
    message.type !== 'events.batch' ||
    !Array.isArray(events) ||
    !events.length ||
    events.some((event) => typeof event?.id !== 'string' || !event.id)
  ) {
    return reply(400);
  }

  let stored = 0;
  try {
    db.exec('BEGIN');
    for (const event of events) stored += insert.run(event.id, JSON.stringify(event)).changes;
    db.exec('COMMIT');
  } catch {
    if (db.isTransaction) db.exec('ROLLBACK');
    return reply(503);
  }
  reply(204);
  console.log(`New events: ${stored}. Duplicates: ${events.length - stored}.`);
}

function subscriptionRequest() {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new Error('Invalid MAX_BYTES.');
  const { WEBHOOK_URL: url, ADDRESS: address, JETTON_MASTER: master } = config;
  const missing = (value) => !value || value.startsWith('<');
  if (
    missing(apiKey) ||
    missing(address) ||
    !URL.canParse(url) ||
    new URL(url).protocol !== 'https:'
  ) {
    throw new Error('Set TONCENTER_API_KEY, ADDRESS, and an HTTPS WEBHOOK_URL.');
  }
  const body = { url, addresses: [address], event_type: stream, start_mc_seqno: 'latest' };
  if (stream === 'jetton_transfers') {
    if (missing(master)) throw new Error('Set JETTON_MASTER to a trusted testnet master.');
    body.filters = { direction: 'incoming', jetton_masters: [master] };
  } else if (stream !== 'transactions') {
    throw new Error('Choose transactions or jetton_transfers.');
  }
  return body;
}

async function getOrCreate() {
  const body = JSON.stringify(request);
  const hash = createHash('sha256').update(body).digest('hex');
  const state = existsSync(stateFile) ? parseEnv(readFileSync(stateFile, 'utf8')) : null;
  if (state && state.HASH !== hash) throw new Error('Restore the original subscription settings.');
  if (state?.ID) {
    id = state.ID;
    secret = state.SECRET;
    if (!secret) throw new Error('Recover the signing secret before restarting.');
    return manage('');
  }

  const key = state?.KEY ?? randomUUID();
  if (!state) saveState(`HASH=${hash}\nKEY=${key}\nSTART=${Date.now()}\n`);
  else if (!state.KEY || !Number(state.START) || Date.now() - Number(state.START) >= 86_400_000) {
    throw new Error('Creation outcome unknown. Check existing subscriptions before retrying.');
  }
  const created = await manage('', { method: 'POST', body, headers: { 'Idempotency-Key': key } });
  if (!created.subscription?.id || !created.secret)
    throw new Error('Incomplete creation response.');
  id = created.subscription.id;
  secret = created.secret;
  saveState(`HASH=${hash}\nID=${id}\nSECRET=${secret}\n`);
  return created.subscription;
}

function saveState(text) {
  const temp = stateFile + '.' + randomUUID();
  writeFileSync(temp, text, { flag: 'wx', mode: 0o600 });
  renameSync(temp, stateFile);
}

async function manage(path, options = {}) {
  const url = id ? base + '/' + encodeURIComponent(id) + path : base;
  const response = await fetch(url, {
    ...options,
    headers: { 'X-API-Key': apiKey, 'Content-Type': 'application/json', ...options.headers },
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok)
    throw new Error(`TON Center returned HTTP ${response.status} for ${path || 'subscription'}.`);
  return response.json();
}

function verifyWebhook(headers, body) {
  const delivery = headers['webhook-id'];
  const time = headers['webhook-timestamp'];
  const signatures = headers['webhook-signature'];
  if (
    !delivery ||
    !/^\d+$/.test(time) ||
    !signatures ||
    Math.abs(Math.floor(Date.now() / 1000) - Number(time)) > 300 ||
    !/^whsec_[A-Za-z0-9+/]{43}=$/.test(secret)
  ) {
    throw new Error('Invalid webhook credentials or timestamp.');
  }

  const key = Buffer.from(secret.slice(6), 'base64');
  const digest = createHmac('sha256', key)
    .update(`${delivery}.${time}.`)
    .update(body)
    .digest('base64');
  const expected = Buffer.from('v1,' + digest);
  const valid = signatures.split(' ').some((signature) => {
    const candidate = Buffer.from(signature);
    return candidate.length === expected.length && timingSafeEqual(candidate, expected);
  });
  if (!valid) throw new Error('Invalid signature.');
  return JSON.parse(body.toString('utf8'));
}
