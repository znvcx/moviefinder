// Parcours des fonctions « avant et après la recherche » : serveur réel et faux TMDB ; faux moteur IA à la fin.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import net from 'node:net';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startMockTmdb } from '../scripts/mock-tmdb.mjs';

const root = path.resolve(import.meta.dirname, '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moviefinder-features-'));
const port = await new Promise((resolve) => {
  const probe = net.createServer().listen(0, '127.0.0.1', () => {
    const p = probe.address().port;
    probe.close(() => resolve(p));
  });
});
const base = `http://127.0.0.1:${port}/api`;
let server;
let tmdb;
let logs = '';

function client() {
  let cookie = '';
  return async (method, p, body) => {
    const res = await fetch(base + p, { method, headers: { 'content-type': 'application/json', 'x-moviefinder': '1', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    const data = res.headers.get('content-type')?.includes('ndjson') ? text.trim().split('\n').map((l) => JSON.parse(l)) : JSON.parse(text || 'null');
    return { status: res.status, data };
  };
}

/** Accès direct à la base, pour simuler le temps qui passe. */
function sql(query, ...params) {
  const db = new DatabaseSync(path.join(dataDir, fs.readdirSync(dataDir).find((f) => f.endsWith('.db'))));
  db.exec('PRAGMA busy_timeout = 5000');
  const out = db.prepare(query).run(...params);
  db.close();
  return out;
}

const alice = client();
const bob = client();
let bobId;

before(async () => {
  tmdb = await startMockTmdb(0);
  const tmdbBase = `http://127.0.0.1:${tmdb.address().port}`;
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], {
    cwd: root,
    env: { ...process.env, ALLOW_PRIVATE_URLS: 'true', PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dataDir, APP_SECRET: 'x'.repeat(40), TMDB_API_KEY: 'test-key', TMDB_BASE_URL: tmdbBase, TMDB_IMAGE_BASE: `${tmdbBase}/t/p`, SETUP_CODE: '', SSO_HEADER: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (d) => (logs += d));
  server.stderr.on('data', (d) => (logs += d));
  for (let i = 0; i < 200; i++) {
    if (server.exitCode !== null) break;
    try {
      if ((await fetch(`${base}/about`)).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  for (const [c, name] of [[alice, 'Alice'], [bob, 'Bob']]) {
    const r = await c('POST', '/auth/register', { email: `${name.toLowerCase()}@example.org`, name, password: 'motdepasse-solide-42' });
    assert.equal(r.status, 201, logs);
  }
});

after(async () => {
  if (server && server.exitCode === null) {
    const exited = new Promise((r) => server.once('exit', r));
    server.kill();
    await exited;
  }
  tmdb?.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const searchDone = (events) => events.find((e) => e.type === 'done')?.search || assert.fail(JSON.stringify(events.at(-1)));

test('à plusieurs : personne n’est visible sans l’avoir choisi', async () => {
  assert.deepEqual((await alice('GET', '/members')).data.members, []);
  assert.equal((await alice('PATCH', '/me', { social: true })).data.user.social, true);
  assert.deepEqual((await alice('GET', '/members')).data.members, []);
  await bob('PATCH', '/me', { social: true });
  const { members } = (await alice('GET', '/members')).data;
  assert.equal(members.length, 1);
  assert.equal(members[0].name, 'Bob');
  assert.ok(!('email' in members[0]));
  bobId = members[0].id;
});

test('à plusieurs : ce que l’autre a vu est écarté, et affiner garde le groupe', async () => {
  await bob('PUT', '/marks/movie/496243', { seen: true });
  const s = searchDone((await alice('POST', '/search', { prompt: 'Un film coréen', media: 'movie', companions: [bobId] })).data);
  assert.deepEqual(s.group.map((g) => g.name), ['Bob']);
  assert.ok(s.items.length > 0);
  assert.ok(!s.items.some((i) => i.ref === 'm496243'));
  const again = searchDone((await alice('POST', '/search', { prompt: 'plus récent', mode: 'refine', parent: s.id })).data);
  assert.deepEqual(again.group.map((g) => g.name), ['Bob']);
  const bad = await alice('POST', '/search', { prompt: 'Un film', companions: ['inconnu'] });
  assert.equal(bad.data.at(-1).type, 'error');
});

test('match : un titre gagne quand tout le monde dit oui', async () => {
  const created = await alice('POST', '/match', { companions: [bobId], media: 'movie' });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const id = created.data.id;
  assert.equal((await bob('GET', '/match')).data.matches[0].id, id);
  const deck = (await bob('GET', `/match/${id}`)).data.items;
  assert.ok(deck.length > 1);
  assert.equal((await alice('POST', `/match/${id}/vote`, { ref: deck[0].ref, yes: true })).data.matches.length, 0);
  const m = (await bob('POST', `/match/${id}/vote`, { ref: deck[0].ref, yes: true })).data.matches;
  assert.equal(m[0].ref, deck[0].ref);
  const stranger = client();
  await stranger('POST', '/auth/register', { email: 'eve@example.org', name: 'Eve', password: 'motdepasse-solide-42' });
  assert.equal((await stranger('GET', `/match/${id}`)).status, 404);
  assert.ok((await bob('GET', '/alerts')).data.alerts.some((a) => a.link === `#/match/${id}`));
});

test('choisis pour moi : un titre à la fois, jamais deux fois le même', async () => {
  const a = (await alice('POST', '/choose', { media: 'movie' })).data.item;
  const b = (await alice('POST', '/choose', { media: 'movie', skip: [a.ref] })).data.item;
  assert.ok(a.title && b.title);
  assert.notEqual(a.ref, b.ref);
  assert.equal((await alice('POST', '/choose', { media: 'movie', maxMinutes: 30 })).data.item, null);
});

test('temps disponible : durée des épisodes et de la série entière', async () => {
  const short = searchDone((await alice('POST', '/search', { prompt: 'Une série coréenne avec des épisodes de 25 min' })).data);
  assert.equal(short.intent.episodeMax, 25);
  assert.equal(short.items.length, 0);
  const binge = searchDone((await alice('POST', '/search', { prompt: 'Une série coréenne à finir ce week-end' })).data);
  assert.equal(binge.intent.totalHours, 10);
  assert.equal(binge.items.length, 0);
  assert.equal(searchDone((await alice('POST', '/search', { prompt: "Un film coréen, j'ai 1h40" })).data).intent.runtimeMax, 100);
});

test('limites personnelles : le titre est écarté des suggestions et signalé sur sa fiche', async () => {
  await alice('PATCH', '/me', { limits: { keys: ['gore', 'inconnue'], words: ['zombie'] } });
  assert.deepEqual((await alice('GET', '/auth/me')).data.user.limits, { keys: ['gore'], words: ['zombie'] });
  const s = searchDone((await alice('POST', '/search', { prompt: 'Un film coréen', media: 'movie' })).data);
  assert.ok(!s.items.some((i) => i.ref === 'm396535'));
  assert.deepEqual((await alice('GET', '/title/movie/396535')).data.warnings, ['zombie']);
  await alice('PATCH', '/me', { limits: { keys: [], words: [] } });
});

test('séries : suivi, reprise sur l’accueil, et plus proposée comme nouveauté', async () => {
  assert.equal((await alice('PUT', '/progress/93405', { state: 'nimporte' })).status, 400);
  const p = (await alice('PUT', '/progress/93405', { state: 'watching', season: 2, episode: 3 })).data.progress;
  assert.deepEqual([p.state, p.season, p.episode], ['watching', 2, 3]);
  const d = (await alice('GET', '/title/tv/93405')).data;
  assert.equal(d.progress.episode, 3);
  assert.equal(d.seasonList.length, 2);
  assert.ok((await alice('GET', '/home')).data.rows.find((r) => r.id === 'watching').items.some((i) => i.ref === 't93405'));
  const s = searchDone((await alice('POST', '/search', { prompt: 'Une série coréenne', media: 'tv' })).data);
  assert.ok(!s.items.some((i) => i.ref === 't93405'));
  await alice('PUT', '/progress/93405', { state: 'done' });
  assert.equal((await alice('GET', '/title/tv/93405')).data.mark.seen, true);
});

test('séries : retirer un suivi ne touche que le sien', async () => {
  await alice('PUT', '/progress/93405', { state: 'watching', season: 1, episode: 2 });
  await bob('PUT', '/progress/93405', { state: 'watching', season: 1, episode: 5 });
  assert.deepEqual((await alice('DELETE', '/progress/93405')).data, { progress: null });
  assert.ok(!(await alice('GET', '/progress')).data.items.some((i) => i.id === 93405));
  assert.ok((await bob('GET', '/progress')).data.items.some((i) => i.id === 93405));
  await bob('DELETE', '/progress/93405');
  await alice('PUT', '/progress/93405', { state: 'done' });
});

test('ce soir : retirer un titre ne touche que le sien', async () => {
  await alice('PUT', '/tonight/movie/129');
  await bob('PUT', '/tonight/movie/129');
  sql("UPDATE tonight SET created_at = datetime('now', '-1 day') WHERE tmdb_id = 129");
  assert.deepEqual((await alice('DELETE', '/tonight/movie/129')).data, { tonight: false });
  assert.ok(!(await alice('GET', '/tonight/pending')).data.items.some((i) => i.id === 129));
  assert.ok((await bob('GET', '/tonight/pending')).data.items.some((i) => i.id === 129));
  await bob('DELETE', '/tonight/movie/129');
});

test('après la séance : la question arrive plus tard et remplit le journal', async () => {
  await alice('PUT', '/tonight/movie/670');
  assert.equal((await alice('GET', '/tonight/pending')).data.items.length, 0);
  sql("UPDATE tonight SET created_at = datetime('now', '-1 day')");
  const [item] = (await alice('GET', '/tonight/pending')).data.items;
  assert.equal(item.id, 670);
  assert.equal((await alice('POST', '/tonight/movie/670', { answer: 'rate', rating: 10 })).status, 200);
  assert.equal((await alice('GET', '/tonight/pending')).data.items.length, 0);
  const j = (await alice('GET', '/journal')).data;
  assert.equal(j.entries[0].tmdbId, 670);
  assert.equal(j.entries[0].date, item.date);
  assert.equal(j.recap.movies, 1);
  assert.equal(j.recap.favorites[0].id, 670);
});

test('journal : dates vérifiées, et chacun ne touche qu’au sien', async () => {
  assert.equal((await alice('POST', '/journal', { media: 'movie', id: 670, date: '2999-01-01' })).status, 400);
  assert.equal((await alice('POST', '/journal', { media: 'movie', id: 670, date: '2020-02-30' })).status, 400);
  const { id } = (await alice('POST', '/journal', { media: 'movie', id: 670, date: '2020-02-01', withWho: 'Bob', note: 'Encore mieux' })).data;
  await bob('DELETE', `/journal/${id}`);
  assert.equal((await alice('GET', '/journal?year=2020')).data.entries.length, 1);
  await alice('DELETE', `/journal/${id}`);
  assert.equal((await alice('GET', '/journal?year=2020')).data.entries.filter((e) => e.id === id).length, 0);
});

test('conseils : l’autre est prévenu, et son avis revient', async () => {
  assert.equal((await alice('POST', '/recos', { media: 'movie', id: 129, to: bobId, note: 'Pour toi' })).status, 201);
  const { alerts, unread } = (await bob('GET', '/alerts')).data;
  assert.ok(unread > 0);
  assert.ok(alerts.some((a) => a.message.includes('Alice te conseille') && a.link === 't/movie/129'));
  await bob('POST', '/alerts/read');
  assert.equal((await bob('GET', '/alerts')).data.unread, 0);
  await bob('PUT', '/marks/movie/129', { rating: 7 });
  assert.equal((await alice('GET', '/recos')).data.sent[0].mark.rating, 7);
});

test('alertes : arrivée sur une plateforme repérée après un premier passage', async () => {
  await alice('PATCH', '/me', { providers: [8, 381, 337] });
  await alice('PUT', '/marks/movie/157336', { watchlist: true });
  sql('UPDATE users SET alerts_checked_at = NULL');
  await alice('GET', '/alerts');
  sql("UPDATE watch_state SET data = json_set(data, '$.on', json('[]'), '$.released', json('false')) WHERE tmdb_id = 157336");
  sql('UPDATE users SET alerts_checked_at = NULL');
  const { alerts } = (await alice('GET', '/alerts')).data;
  assert.ok(alerts.some((a) => /Interstellar » est arrivé sur/.test(a.message)));
  assert.ok(alerts.some((a) => /Interstellar » est sorti/.test(a.message)));
});

test('abonnements : ce que chaque plateforme apporte à la liste', async () => {
  const r = (await alice('GET', '/subscriptions')).data;
  assert.ok(r.wanted >= 1);
  assert.equal(r.owned.length, 3);
  assert.ok(r.owned[0].count >= 1);
});

test('ça va me plaire : un verdict argumenté', async () => {
  for (const id of [496243, 290098, 705996]) await alice('PUT', `/marks/movie/${id}`, { rating: 9 });
  const v = (await alice('POST', '/verdict/movie/491584')).data;
  assert.ok(['yes', 'maybe', 'no'].includes(v.verdict));
  assert.ok(v.reasons.length);
  assert.equal(v.ai, false);
});

test('programme : une liste ordonnée, partageable', async () => {
  const r = await alice('POST', '/program', { theme: 'Cycle Park Chan-wook', count: 3 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const list = (await alice('GET', `/lists/${r.data.list.id}`)).data;
  assert.deepEqual(list.items.map((i) => i.id).sort(), [290098, 670, 705996].sort());
  assert.equal((await alice('POST', '/program', { theme: 'un truc sympa' })).status, 404);
  assert.deepEqual(list.items.map((i) => i.position), list.items.map((_, i) => i + 1));
  const years = list.items.map((i) => i.year);
  assert.deepEqual(years, [...years].sort());
  const { token } = (await alice('POST', '/shares', { kind: 'list', target: list.id })).data;
  assert.deepEqual((await client()('GET', `/shared/${token}`)).data.items.map((i) => i.id), list.items.map((i) => i.id));
});

test('export : le suivi et le journal en font partie', async () => {
  const data = (await alice('GET', '/me/export')).data;
  assert.ok(data.progress.length && data.journal.length && data.recommendations.length);
});

test('avec une IA : avis, programme vérifié sur TMDB, et les goûts de l’autre sont transmis sans son nom', async (t) => {
  const prompts = [];
  const llm = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const [system, user] = JSON.parse(body).messages.map((m) => m.content);
      prompts.push({ system, user });
      let out = { summary: 'Ta demande.', candidates: [] };
      if (system.includes('honest-verdict')) out = { verdict: 'no', score: 20, reasons: ['Trop lent pour toi — vraiment.'] };
      else if (system.includes('programme module'))
        out = { name: 'Vengeance', items: [{ title: 'Old Boy', year: 2003, media: 'movie', why: 'Commence fort.' }, { title: 'Film inventé', year: 2001, media: 'movie', why: 'x' }, { title: 'Mademoiselle', year: 2016, media: 'movie', why: 'Puis ceci.' }] };
      else if (system.includes('final curator')) out = { picks: [] };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }));
    });
  });
  await new Promise((r) => llm.listen(0, '127.0.0.1', r));
  t.after(() => llm.close());
  const add = await alice('POST', '/admin/engines', { provider: 'openai_compatible', model: 'fake', baseUrl: `http://127.0.0.1:${llm.address().port}/v1`, apiKey: 'sk-test-123456' });
  assert.equal(add.status, 201, JSON.stringify(add.data));

  const v = (await alice('POST', '/verdict/movie/581734')).data;
  assert.deepEqual([v.ai, v.verdict, v.score], [true, 'no', 20]);
  assert.ok(!v.reasons[0].includes('—'));

  const p = await alice('POST', '/program', { theme: 'La vengeance', count: 3 });
  assert.equal(p.status, 201, JSON.stringify(p.data));
  assert.equal(p.data.ai, true);
  const list = (await alice('GET', `/lists/${p.data.list.id}`)).data;
  assert.equal(list.name, 'Vengeance');
  assert.deepEqual(list.items.map((i) => [i.title, i.note]), [['Old Boy', 'Commence fort.'], ['Mademoiselle', 'Puis ceci.']]);

  await bob('PUT', '/marks/movie/1018', { rating: 9 });
  await alice('POST', '/search', { prompt: 'Un drame', companions: [bobId] });
  const sent = prompts.find((x) => x.system.includes('query-understanding')).user;
  assert.match(sent, /viewer 2[\s\S]*Mulholland/);
  assert.ok(!sent.includes('Bob'));
});

test('contrôle parental abaissé : masque journal, alertes, match en cours et ce soir', async () => {
  // Bob enregistre un titre 16+ (670 Old Boy) et un titre tout public (129 Chihiro) avant la limite d'âge.
  await bob('PUT', '/marks/movie/670', { rating: 9 });
  await bob('POST', '/journal', { media: 'movie', id: 670, date: '2026-01-10' });
  await bob('POST', '/journal', { media: 'movie', id: 129, date: '2026-01-11' });
  await bob('PUT', '/tonight/movie/670');
  await bob('PUT', '/tonight/movie/129');
  sql("UPDATE tonight SET created_at = datetime('now', '-1 day')");
  await alice('POST', '/recos', { media: 'movie', id: 670, to: bobId, note: 'Un classique' });
  sql("INSERT INTO alerts (user_id, key, message, link) SELECT user_id, 'old-title-link', message, '#/t/movie/670' FROM alerts WHERE link = 't/movie/670' LIMIT 1");
  const matchRes = await alice('POST', '/match', { companions: [bobId] });
  const matchId = matchRes.data.id;
  // Injecte aussi 670 et 129 dans le match si non présents, pour garantir les deux cas.
  sql(`UPDATE matches SET items = ? WHERE uuid = ?`, JSON.stringify([
    { media: 'movie', id: 670, ref: 'm670', title: 'Old Boy', poster: null, year: 2003, genres: [] },
    { media: 'movie', id: 129, ref: 'm129', title: 'Le Voyage de Chihiro', poster: null, year: 2001, genres: [] },
  ]), matchId);

  // L'administrateur abaisse la limite d'âge de Bob à 10 ans.
  assert.equal((await alice('PATCH', `/admin/users/${bobId}`, { maxAge: 10 })).status, 200);

  // #50 : journal et bilan filtrés.
  const j = (await bob('GET', '/journal?year=2026')).data;
  assert.ok(!j.entries.some((e) => e.tmdbId === 670));
  assert.ok(j.entries.some((e) => e.tmdbId === 129));
  assert.ok(!j.recap.favorites.some((f) => f.id === 670));
  assert.equal(j.recap.movies, 1);

  // #51 : alertes déjà reçues masquées et décompte non lu cohérent.
  const al = (await bob('GET', '/alerts')).data;
  assert.ok(!al.alerts.some((a) => a.link.endsWith('t/movie/670')));
  assert.equal(al.unread, al.alerts.filter((a) => !a.read).length);

  // #52 : cartes du match filtrées et vote sur titre interdit refusé.
  const m = (await bob('GET', `/match/${matchId}`)).data;
  assert.deepEqual(m.items.map((i) => i.ref), ['m129']);
  assert.equal((await bob('POST', `/match/${matchId}/vote`, { ref: 'm670', yes: true })).status, 403);
  assert.equal((await bob('POST', `/match/${matchId}/vote`, { ref: 'm129', yes: true })).status, 200);

  // #53 : titres en attente (« Alors ? ») filtrés.
  const pending = (await bob('GET', '/tonight/pending')).data.items;
  assert.deepEqual(pending.map((i) => i.id), [129]);

  // Abonnements : les titres « à voir » au-dessus de l'âge limite sont exclus.
  await bob('PUT', '/marks/movie/290098', { watchlist: true });
  await bob('PUT', '/marks/movie/129', { watchlist: true });
  const subs = (await bob('GET', '/subscriptions')).data;
  assert.equal(subs.wanted, 1);
  assert.ok(![...subs.owned, ...subs.others].some((p) => p.items.some((i) => i.id === 290098)));
});
