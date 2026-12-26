// Notifications par e-mail : choix de chaque personne, double confirmation, file d'envoi, regroupement,
// résumé quotidien, désinscription et reprise après une panne.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

// Faux Mailgun : garde chaque message reçu.
const sent = [];
let reply = { status: 200, body: { id: '<x>', message: 'Queued' } };
const fake = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => (raw += d));
  req.on('end', () => {
    const form = Object.fromEntries(new URLSearchParams(raw));
    if (reply.status === 200) sent.push(form);
    res.writeHead(reply.status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(reply.body));
  });
});
await new Promise((r) => fake.listen(0, '127.0.0.1', r));

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'moviefinder-notify-'));
process.env.APP_SECRET = 'test-secret-assez-long-pour-ne-pas-avertir-du-tout';
process.env.MAILGUN_BASE_URL = `http://127.0.0.1:${fake.address().port}`;

const { q, db } = await import('../src/db/index.js');
const { updateSettings } = await import('../src/services/settings.js');
const N = await import('../src/services/mail-notify.js');

const server = await new Promise((resolve) => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = req.headers['x-test-user'] ? q.one('SELECT * FROM users WHERE id = ?', Number(req.headers['x-test-user'])) : undefined;
    next();
  });
  app.use('/api/mail', N.mailPublicRouter);
  app.use('/api/me/mail', (req, res, next) => (req.user ? next() : res.status(401).end()), N.mailMeRouter);
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
  const s = app.listen(0, '127.0.0.1', () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;

after(() => {
  server.close();
  fake.close();
  db.close();
  fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const PUBLIC = 'https://films.exemple.fr/app';
const addUser = (name) => Number(q.run('INSERT INTO users (uuid, email, name, password_hash) VALUES (?, ?, ?, ?)', crypto.randomUUID(), `${name}@test.fr`, name, 'x').lastInsertRowid);
const as = (id) => ({ 'x-test-user': String(id), 'content-type': 'application/json' });
const get = (p, id) => fetch(`${base}${p}`, { headers: id ? as(id) : {} });
const put = (p, id, body) => fetch(`${base}${p}`, { method: 'PUT', headers: as(id), body: JSON.stringify(body) });
/** Un lien de l'e-mail pointe vers l'adresse publique : on le rejoue sur le serveur de test. */
const local = (url) => url.replace(`${PUBLIC}`, base);
const linkIn = (text, part) => text.split(/\s+/).find((w) => w.includes(part));
const confirm = async (userId, mode) => {
  const before = sent.length;
  const r = await (await put('/api/me/mail', userId, { mode })).json();
  assert.equal(r.pending, true);
  const url = linkIn(sent[before].text, '/api/mail/confirm');
  assert.equal((await fetch(local(url))).status, 200);
};

test('sans Mailgun ni adresse publique, rien n’est mis en file et le choix est refusé', async () => {
  const id = addUser('inactif');
  assert.equal(N.mailAvailable(), false);
  assert.equal(N.queueMail(id, { key: 'a', title: 'Titre' }), false);
  assert.equal((await put('/api/me/mail', id, { mode: 'instant' })).status, 400);
  const state = await (await get('/api/me/mail', id)).json();
  assert.deepEqual({ available: state.available, mode: state.mode }, { available: false, mode: 'off' });
  updateSettings({ 'mail.mailgunDomain': 'mg.exemple.fr', 'mail.mailgunApiKey': 'key-test-1', 'mail.enabled': true, 'mail.digestHour': 8 }, null);
  assert.equal(N.mailAvailable(), false, 'il manque encore l’adresse publique');
  updateSettings({ 'mail.publicUrl': PUBLIC }, null);
  assert.equal(N.mailAvailable(), true);
});

test('double confirmation : le mode ne change qu’au clic sur le lien, et un lien trafiqué est refusé', async () => {
  const id = addUser('lea');
  assert.equal(N.queueMail(id, { key: 'k0', title: 'Avant' }), false, 'rien ne part sans demande');
  const r = await (await put('/api/me/mail', id, { mode: 'instant' })).json();
  assert.equal(r.pending, true);
  assert.equal(r.mode, 'off');
  const mail = sent.at(-1);
  assert.equal(mail.to, 'lea@test.fr');
  const url = linkIn(mail.text, '/api/mail/confirm');
  assert.ok(url.startsWith(`${PUBLIC}/api/mail/confirm?u=${id}&m=instant&t=`));
  assert.equal(N.queueMail(id, { key: 'k1', title: 'Pas encore' }), false);

  assert.equal((await fetch(local(url).replace('m=instant', 'm=daily'))).status, 400, 'le mode fait partie du jeton');
  assert.equal((await fetch(local(url).replace(/t=.*/, 't=faux'))).status, 400);
  assert.equal((await fetch(local(url))).status, 200);
  assert.equal((await (await get('/api/me/mail', id)).json()).mode, 'instant');
  // Une fois l’adresse confirmée, changer de mode ne redemande rien.
  const again = await (await put('/api/me/mail', id, { mode: 'daily' })).json();
  assert.deepEqual({ mode: again.mode, pending: again.pending }, { mode: 'daily', pending: false });
  await put('/api/me/mail', id, { mode: 'instant' });
});

test('envoi immédiat : regroupé, avec liens absolus et désinscription, sans doublon', async () => {
  const id = addUser('max');
  await confirm(id, 'instant');
  assert.equal(N.queueMail(id, { key: 'price:1', title: '« Dune » est arrivé', link: '#/t/movie/12' }), true);
  assert.equal(N.queueMail(id, { key: 'out:2', title: '« Alien » est sorti.', link: '#/t/movie/13' }), true);
  const before = sent.length;
  const at = new Date(Date.now() + 3600_000);
  assert.equal(await N.flushMail({ at }), 1, 'un seul message pour les deux alertes');
  const m = sent[before];
  assert.match(m.subject, /^2 nouveautés sur /);
  assert.ok(m.text.includes(`${PUBLIC}/#/t/movie/12`) && m.text.includes(`${PUBLIC}/#/t/movie/13`));
  assert.ok(m.html.includes('Dune'));
  assert.ok(m['h:List-Unsubscribe'].startsWith(`<${PUBLIC}/api/mail/unsubscribe?u=${id}&t=`));

  // La même alerte n’est jamais renvoyée.
  N.queueMail(id, { key: 'price:1', title: '« Dune » est arrivé' });
  assert.equal(await N.flushMail({ at: new Date(Date.now() + 2 * 3600_000) }), 0);

  // Une alerte seule : son texte devient l’objet.
  N.queueMail(id, { key: 'out:3', title: '« Heat » est sorti.' });
  const n = sent.length;
  assert.equal(await N.flushMail({ at: new Date(Date.now() + 3 * 3600_000) }), 1);
  assert.equal(sent[n].subject, '« Heat » est sorti.');
});

test('envoi immédiat : deux passages rapprochés ne produisent pas deux messages', async () => {
  const id = addUser('vif');
  await confirm(id, 'instant');
  N.queueMail(id, { key: 'a', title: 'Un' });
  const first = await N.flushMail({ at: new Date(Date.now() + 10 * 60_000) });
  N.queueMail(id, { key: 'b', title: 'Deux' });
  assert.equal(first, 1);
  assert.equal(await N.flushMail({ at: new Date(Date.now() + 10 * 60_000 + 30_000) }), 0, 'trop tôt : on regroupe');
  assert.equal(await N.flushMail({ at: new Date(Date.now() + 30 * 60_000) }), 1);
});

test('résumé quotidien : après l’heure choisie, une fois par jour', async () => {
  const id = addUser('rose');
  await confirm(id, 'daily');
  N.queueMail(id, { key: 'd1', title: 'Matin' });
  const day = (h) => new Date(2031, 0, 5, h, 0);
  assert.equal(await N.flushMail({ at: day(3) }), 0, 'avant 8 h');
  const n = sent.length;
  assert.equal(await N.flushMail({ at: day(9) }), 1);
  assert.equal(sent[n].to, 'rose@test.fr');
  N.queueMail(id, { key: 'd2', title: 'Après-midi' });
  assert.equal(await N.flushMail({ at: day(15) }), 0, 'déjà reçu aujourd’hui');
  assert.equal(await N.flushMail({ at: new Date(2031, 0, 6, 9, 0) }), 1, 'le lendemain');
});

test('désinscription : un clic, plus rien ne part, et ce qui attendait est jeté', async () => {
  const id = addUser('ugo');
  await confirm(id, 'instant');
  N.queueMail(id, { key: 'u1', title: 'Premier message' });
  await N.flushMail({ at: new Date(Date.now() + 99 * 3600_000) });
  const url = linkIn(sent.at(-1).text, '/api/mail/unsubscribe');
  assert.ok(url, 'chaque message porte son lien de désinscription');

  N.queueMail(id, { key: 'u2', title: 'En attente' });
  assert.equal((await fetch(local(url).replace(/t=.*/, 't=faux'))).status, 400);
  assert.equal((await get('/api/me/mail', id).then((r) => r.json())).mode, 'instant', 'un faux lien ne change rien');
  assert.equal((await fetch(local(url))).status, 200);
  assert.equal((await get('/api/me/mail', id).then((r) => r.json())).mode, 'off');

  const n = sent.length;
  assert.equal(await N.flushMail({ at: new Date(Date.now() + 120 * 3600_000) }), 0);
  assert.equal(sent.length, n, 'ce qui attendait ne part pas');
  assert.equal(N.queueMail(id, { key: 'u3', title: 'Après' }), false);
});

test('changer d’adresse, suspendre le compte ou arrêter coupe les envois', async () => {
  const id = addUser('eva');
  await confirm(id, 'instant');
  q.run('UPDATE users SET email = ? WHERE id = ?', 'eva-nouvelle@test.fr', id);
  assert.equal(N.queueMail(id, { key: 'e1', title: 'Ancienne adresse' }), false, 'l’adresse n’est plus confirmée');
  assert.equal((await (await get('/api/me/mail', id)).json()).mode, 'off');

  const id2 = addUser('zoe');
  await confirm(id2, 'instant');
  N.queueMail(id2, { key: 'z1', title: 'Prévu' });
  q.run('UPDATE users SET disabled = 1 WHERE id = ?', id2);
  const n = sent.length;
  assert.equal(await N.flushMail({ at: new Date(Date.now() + 200 * 3600_000) }), 0);
  assert.equal(sent.length, n);
  assert.equal(q.one('SELECT COUNT(*) AS n FROM mail_outbox WHERE user_id = ?', id2).n, 0, 'la file est vidée');
  assert.equal(N.queueMail(id2, { key: 'z2', title: 'Suspendu' }), false);
});

test('une panne de Mailgun ne perd rien : réessai au passage suivant, abandon après cinq échecs', async () => {
  const id = addUser('tim');
  await confirm(id, 'instant');
  N.queueMail(id, { key: 'p1', title: 'À renvoyer' });
  reply = { status: 500, body: { message: 'boom' } };
  const n = sent.length;
  assert.equal(await N.flushMail({ at: new Date(Date.now() + 300 * 3600_000) }), 0);
  assert.equal(q.one('SELECT tries FROM mail_outbox WHERE user_id = ? AND key = ?', id, 'p1').tries, 1);
  reply = { status: 200, body: { id: '<x>', message: 'Queued' } };
  assert.equal(await N.flushMail({ at: new Date(Date.now() + 301 * 3600_000) }), 1);
  assert.equal(sent.length, n + 1);

  N.queueMail(id, { key: 'p2', title: 'Perdu' });
  reply = { status: 500, body: { message: 'boom' } };
  for (let i = 0; i < 6; i++) await N.flushMail({ at: new Date(Date.now() + (400 + i) * 3600_000) });
  reply = { status: 200, body: { id: '<x>', message: 'Queued' } };
  assert.equal(q.one('SELECT tries FROM mail_outbox WHERE user_id = ? AND key = ?', id, 'p2').tries, 5);
  assert.equal(await N.flushMail({ at: new Date(Date.now() + 500 * 3600_000) }), 0, 'abandonné');
});

test('recherche en arrière-plan : seulement pour qui reçoit des e-mails, à la cadence réglée', async () => {
  const on = addUser('nina');
  await confirm(on, 'instant');
  const off = addUser('otto');
  const seen = [];
  await N.refreshDue(async (u) => seen.push(u.id), { limit: 100 });
  assert.ok(seen.includes(on));
  assert.ok(!seen.includes(off));
  seen.length = 0;
  await N.refreshDue(async (u) => seen.push(u.id), { limit: 100 });
  assert.ok(!seen.includes(on), 'vérifié il y a moins de six heures');
});

test('une alerte de l’application devient un e-mail pour qui l’a demandé, une seule fois', async () => {
  const { notify } = await import('../src/services/alerts.js');
  const withMail = addUser('lou');
  await confirm(withMail, 'instant');
  const without = addUser('mia');
  const n = sent.length;
  for (const id of [withMail, without]) {
    notify(id, { key: 'price:g7:5', message: '« Dune » passe à sur Netflix.', link: '#/t/movie/7' });
    notify(id, { key: 'price:g7:5', message: '« Dune » passe à sur Netflix.', link: '#/t/movie/7' });
  }
  assert.equal(q.one('SELECT COUNT(*) AS n FROM alerts WHERE user_id = ?', without).n, 1, 'l’alerte reste dans l’application pour tous');
  assert.equal(await N.flushMail({ at: new Date(Date.now() + 700 * 3600_000) }), 1);
  assert.equal(sent.length, n + 1);
  assert.equal(sent.at(-1).to, 'lou@test.fr');
  assert.equal(sent.at(-1).subject, '« Dune » passe à sur Netflix.');
});

test('ménage de mail_outbox : garde les messages envoyés 30 jours, purge les échecs après 14 jours', async () => {
  const id = addUser('purge');
  await confirm(id, 'instant');
  const daysAgo = (d) => new Date(Date.now() - d * 24 * 3600_000).toISOString();
  q.run("INSERT INTO mail_outbox (user_id, key, title, sent_at, created_at) VALUES (?, 'sent-20d', 'Envoyé 20j', ?, datetime('now', '-20 days'))", id, daysAgo(20));
  q.run("INSERT INTO mail_outbox (user_id, key, title, sent_at, created_at) VALUES (?, 'sent-31d', 'Envoyé 31j', ?, datetime('now', '-31 days'))", id, daysAgo(31));
  q.run("INSERT INTO mail_outbox (user_id, key, title, tries, sent_at, created_at) VALUES (?, 'fail-15d', 'Échec 15j', 5, NULL, datetime('now', '-15 days'))", id);
  await N.flushMail();
  const keys = q.all('SELECT key FROM mail_outbox WHERE user_id = ?', id).map((r) => r.key);
  assert.deepEqual(keys, ['sent-20d']);
});

test('routes publiques /api/mail/* : limitées en fréquence', async () => {
  let status = 200;
  for (let i = 0; i < 65; i++) {
    const res = await fetch(`${base}/api/mail/confirm?u=1&m=instant&t=faux`);
    status = res.status;
    if (status === 429) break;
  }
  assert.equal(status, 429);
});
