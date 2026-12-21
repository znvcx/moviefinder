// Trois modes d'inscription et droit de chaque compte aux clés IA de l'instance, sur une base venue de l'ancienne version.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

const root = path.resolve(import.meta.dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moviefinder-modes-'));
let server;
let base;

function client(headers = {}) {
  let cookie = '';
  return async (method, url, body) => {
    const res = await fetch(`${base}${url}`, { method, headers: { 'content-type': 'application/json', 'x-moviefinder': '1', cookie, ...headers }, body: body && JSON.stringify(body) });
    const set = res.headers.getSetCookie()[0];
    if (set) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => null) };
  };
}
const signup = (c, name) => c('POST', '/auth/register', { name, email: `${name}@exemple.org`, password: 'trois mots sans lien 42' });
const engine = (model) => ({ provider: 'openai_compatible', model, baseUrl: 'http://127.0.0.1:9/v1', apiKey: 'cle-de-test-123456' });
const admin = client();
const ai = async (c) => (await c('GET', '/auth/me')).data.ai;
const mode = async (registrationMode) => assert.equal((await admin('PATCH', '/admin/settings', { registrationMode })).status, 200);
const userId = async (name) => (await admin('GET', '/admin/users')).data.users.find((u) => u.name === name).id;

before(async () => {
  // Base d'avant : pas de colonne instance_keys, inscriptions fermées par l'ancien réglage.
  const old = new DatabaseSync(path.join(dir, 'moviefinder.db'));
  old.exec(fs.readFileSync(path.join(root, 'src/db/schema.sql'), 'utf8').replace(/^ {2}instance_keys .*\n/m, ''));
  old.exec("INSERT INTO settings VALUES ('allowRegistration', 'false'); INSERT INTO users (uuid, email, name, password_hash) VALUES ('ancien', 'ancien@exemple.org', 'ancien', '')");
  old.close();
  const port = await new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port: p } = s.address();
      s.close(() => resolve(p));
    });
  });
  base = `http://127.0.0.1:${port}/api`;
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dir, APP_SECRET: 'x'.repeat(40), ALLOW_PRIVATE_URLS: 'true', PRICES_URL: '', SETUP_CODE: 'code-1234', BASE_PATH: '/', SECURE_COOKIES: 'false', SSO_HEADER: 'ynh_user' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${base}/about`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal((await admin('POST', '/auth/register', { name: 'admin', email: 'admin@exemple.org', password: 'trois mots sans lien 42', setupCode: 'code-1234' })).status, 201);
  assert.equal((await admin('POST', '/admin/engines', engine('commun'))).status, 201);
});

after(async () => {
  const gone = new Promise((r) => server.once('exit', r));
  server.kill();
  await gone;
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test("l'ancien réglage « fermées » est repris, et les comptes existants gardent les clés de l'instance", async () => {
  const about = (await client()('GET', '/about')).data;
  assert.equal(about.registration, false);
  assert.equal(about.config.registrationMode, 'closed');
  assert.equal((await signup(client(), 'refuse')).status, 403);
  assert.equal((await admin('GET', '/admin/users')).data.users.find((u) => u.name === 'ancien').instanceKeys, true);
});

test('un ancien export de configuration reste importable', async () => {
  const r = await admin('POST', '/admin/config/import', { payload: { values: { allowRegistration: true } }, values: { allowRegistration: true } });
  assert.equal(r.status, 200);
  assert.equal((await client()('GET', '/about')).data.config.registrationMode, 'open');
  assert.equal((await admin('PATCH', '/admin/settings', { registrationMode: 'autre' })).status, 400);
});

test("ouvertes : un nouveau compte utilise les clés de l'instance, puis l'administration les lui retire", async () => {
  await mode('open');
  const c = client();
  assert.equal((await signup(c, 'ouvert')).status, 201);
  assert.equal((await ai(c)).available, true);
  const id = await userId('ouvert');
  assert.equal((await c('PATCH', `/admin/users/${id}`, { instanceKeys: true })).status, 403);
  assert.equal((await admin('PATCH', `/admin/users/${id}`, { instanceKeys: 'non' })).status, 400);
  assert.equal((await admin('PATCH', `/admin/users/${id}`, { instanceKeys: false })).status, 200);
  const now = await ai(c);
  assert.deepEqual([now.available, now.reason, now.quota], [false, 'own_key', null]);
});

test('clé personnelle obligatoire : inscription possible, IA avec sa propre clé, accès accordé ensuite', async () => {
  await mode('own_keys');
  const about = (await client()('GET', '/about')).data;
  assert.deepEqual([about.registration, about.ownKeys], [true, true]);
  const c = client();
  assert.equal((await signup(c, 'perso')).status, 201);
  assert.deepEqual([(await ai(c)).available, (await ai(c)).reason], [false, 'own_key']);

  // Même si les clés personnelles sont coupées pour les autres, ce compte doit pouvoir brancher la sienne.
  await admin('PATCH', '/admin/settings', { userKeys: false });
  const own = await c('POST', '/me/engines', engine('perso'));
  assert.equal(own.status, 201);
  assert.deepEqual([(await ai(c)).available, (await ai(c)).own], [true, true]);
  await admin('PATCH', '/admin/settings', { userKeys: true });

  // Le droit aux clés de l'instance ne change rien tant que la personne a sa clé : la sienne prime.
  await admin('PATCH', `/admin/users/${await userId('perso')}`, { instanceKeys: true });
  assert.equal((await ai(c)).own, true);
  await c('DELETE', `/me/engines/${own.data.id}`);
  const shared = await ai(c);
  assert.deepEqual([shared.available, shared.own, shared.instanceKeys], [true, false, true]);
  assert.equal((await ai(admin)).available, true, "l'administrateur garde les clés de l'instance");
});

test('le portail suit le même mode', async () => {
  await mode('own_keys');
  assert.equal((await ai(client({ ynh_user: 'portail1' }))).reason, 'own_key');
  await mode('closed');
  assert.equal((await ai(client({ ynh_user: 'portail2' }))).available, true);
});
