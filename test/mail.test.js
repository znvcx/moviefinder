// Envoi d'e-mails par Mailgun : réglages, essai depuis l'administration, messages d'erreur.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateSettingValue, SCHEMA_MAP, clientSchema } from '../src/services/config-schema.js';
import { explainMailgun } from '../src/services/mail.js';

const root = path.resolve(import.meta.dirname, '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moviefinder-mail-test-'));
const port = await new Promise((resolve) => {
  const probe = net.createServer().listen(0, '127.0.0.1', () => {
    const p = probe.address().port;
    probe.close(() => resolve(p));
  });
});

let server;
let fake;
let admin;
let member;
const calls = [];
let reply = { status: 200, body: { id: '<abc@mg.exemple.fr>', message: 'Queued. Thank you.' } };

function client() {
  let cookie = '';
  const call = async (method, p, body) => {
    const res = await fetch(`http://127.0.0.1:${port}/api${p}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-moviefinder': '1', cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: res.status, json, text };
  };
  return {
    get: (p) => call('GET', p),
    post: (p, b) => call('POST', p, b ?? {}),
    patch: (p, b) => call('PATCH', p, b ?? {}),
    register: (name) => call('POST', '/auth/register', { email: `${name.toLowerCase()}@test.fr`, name, password: 'trois mots sans lien 42' }),
  };
}

before(async () => {
  // Faux Mailgun : garde ce qu'il reçoit, répond ce que le test demande.
  fake = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      calls.push({ url: req.url, auth: req.headers.authorization, form: Object.fromEntries(new URLSearchParams(raw)) });
      res.writeHead(reply.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(reply.body));
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], {
    cwd: root,
    env: { ...process.env, DATA_DIR: dataDir, PORT: String(port), HOST: '127.0.0.1', ALLOW_REGISTRATION: 'true', MAILGUN_BASE_URL: `http://127.0.0.1:${fake.address().port}` },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('démarrage trop long')), 15_000);
    server.stdout.on('data', (d) => String(d).includes('tourne sur') && (clearTimeout(timer), resolve()));
    server.on('exit', (c) => reject(new Error(`arrêt ${c}`)));
  });
  admin = client();
  member = client();
  assert.equal((await admin.register('Boss')).status, 201);
  assert.equal((await member.register('Zoe')).status, 201);
});

after(async () => {
  if (server && server.exitCode === null) {
    await new Promise((resolve) => {
      const t = setTimeout(resolve, 2000);
      server.once('exit', () => (clearTimeout(t), resolve()));
      server.kill('SIGTERM');
    });
  }
  fake?.close();
  try {
    fs.rmSync(dataDir, { recursive: true, force: true });
  } catch {}
});

test('le schéma décrit la configuration Mailgun et son mode d’emploi', () => {
  for (const key of ['mail.enabled', 'mail.mailgunRegion', 'mail.mailgunDomain', 'mail.mailgunApiKey', 'mail.fromAddress', 'mail.fromName']) {
    assert.ok(SCHEMA_MAP.get(key), key);
    assert.equal(SCHEMA_MAP.get(key).public, false, `${key} ne doit pas être public`);
  }
  assert.equal(SCHEMA_MAP.get('mail.mailgunApiKey').secret, true);
  const dom = clientSchema().domains.find((d) => d.id === 'mail');
  assert.ok(dom.guide.steps.length >= 4);
  assert.equal(dom.guide.action.endpoint, '/admin/mail/test');
  assert.ok(clientSchema().fields.find((f) => f.key === 'mail.mailgunApiKey').help);
});

test('validation : domaine et adresse sont contrôlés et mis en minuscules', () => {
  const domain = SCHEMA_MAP.get('mail.mailgunDomain');
  assert.deepEqual(validateSettingValue(domain, ' MG.Exemple.fr '), { ok: true, value: 'mg.exemple.fr' });
  assert.deepEqual(validateSettingValue(domain, ''), { ok: true, value: '' });
  for (const bad of ['https://mg.exemple.fr', 'no-reply@mg.exemple.fr', 'exemple', 'mg exemple.fr']) assert.equal(validateSettingValue(domain, bad).ok, false, bad);
  const from = SCHEMA_MAP.get('mail.fromAddress');
  assert.equal(validateSettingValue(from, 'no-reply@mg.exemple.fr').ok, true);
  assert.equal(validateSettingValue(from, 'pas une adresse').ok, false);
  assert.equal(validateSettingValue(from, 'a@b.fr\nbcc: x@y.fr').ok, false);
});

test('les messages d’erreur de Mailgun sont lisibles', () => {
  assert.match(explainMailgun(401), /clé API/);
  assert.match(explainMailgun(404), /région/);
  assert.match(explainMailgun(403, 'Sandbox subdomains are for test purposes only'), /Authorized Recipients/);
  assert.match(explainMailgun(500, 'oups'), /500/);
});

test('essai d’envoi : réservé à l’administration, refusé tant que rien n’est configuré', async () => {
  assert.equal((await member.post('/admin/mail/test')).status, 403);
  assert.equal((await client().post('/admin/mail/test')).status, 401);
  const none = await admin.post('/admin/mail/test');
  assert.equal(none.status, 400);
  assert.match(none.json.error, /pas configuré/);
  assert.equal(calls.length, 0);
});

test('essai d’envoi : la requête vers Mailgun est complète, la clé ne ressort jamais', async () => {
  const saved = await admin.patch('/admin/config', {
    values: { 'mail.mailgunDomain': 'MG.exemple.fr', 'mail.mailgunApiKey': 'key-secrete-123456', 'mail.mailgunRegion': 'eu', 'mail.fromName': 'Ma Salle "test"' },
  });
  assert.equal(saved.status, 200, saved.text);
  assert.ok(!saved.text.includes('key-secrete-123456'));

  // Activé ou non, l'essai part : on configure avant d'activer.
  const ok = await admin.post('/admin/mail/test');
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.json.to, 'boss@test.fr');
  assert.equal(ok.json.enabled, false);

  const call = calls.at(-1);
  assert.equal(call.url, '/v3/mg.exemple.fr/messages');
  assert.equal(call.auth, `Basic ${Buffer.from('api:key-secrete-123456').toString('base64')}`);
  assert.equal(call.form.to, 'boss@test.fr');
  assert.equal(call.form.from, '"Ma Salle test" <no-reply@mg.exemple.fr>');
  assert.ok(call.form.subject && call.form.text);

  // Ni l'historique, ni l'export, ni la lecture de la configuration ne livrent la clé.
  for (const p of ['/admin/config', '/admin/config/export', '/admin/config/audit']) assert.ok(!(await admin.get(p)).text.includes('key-secrete-123456'), p);
});

test('essai d’envoi : les refus de Mailgun sont expliqués', async () => {
  reply = { status: 401, body: { message: 'Forbidden' } };
  const refused = await admin.post('/admin/mail/test');
  assert.equal(refused.status, 502);
  assert.match(refused.json.error, /clé API/);
  assert.ok(!refused.text.includes('key-secrete'));

  reply = { status: 404, body: { message: 'Domain not found' } };
  assert.match((await admin.post('/admin/mail/test')).json.error, /domaine/);
  reply = { status: 200, body: { id: '<x>', message: 'Queued' } };
});

test('essai d’envoi : limité en fréquence', async () => {
  let last;
  for (let i = 0; i < 8; i++) last = await admin.post('/admin/mail/test');
  assert.equal(last.status, 429);
});
