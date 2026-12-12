// Parcours de bout en bout : serveur réel, faux TMDB, faux moteur IA compatible OpenAI.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startMockTmdb } from '../scripts/mock-tmdb.mjs';

const root = path.resolve(import.meta.dirname, '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moviefinder-test-'));
const port = 4100 + Math.floor(Math.random() * 400);
const base = `http://127.0.0.1:${port}/api`;
let server;
let tmdb;
let llm;
let llmCalls = [];
let logs = '';

/** Faux moteur IA : comprend « romance coréenne », invente un titre, puis classe en glissant une réf. inconnue. */
function startFakeLLM() {
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const data = JSON.parse(body);
      const system = data.messages[0].content;
      const user = data.messages[1].content;
      llmCalls.push({ system, user, auth: req.headers.authorization });
      let out;
      if (system.includes('query-understanding')) {
        out = {
          summary: 'Des romances coréennes récentes et originales.',
          media: 'any',
          genres: ['romance'],
          excludeGenres: ['horror', 'not-a-genre'],
          countries: ['KR', 'zz-invalid'],
          languages: ['ko'],
          yearFrom: 2016,
          yearTo: null,
          popularity: 'any',
          keywords: ['first love'],
          people: [],
          similarTo: [],
          mood: 'tender',
          plot: 'Two people reconnect years later.',
          avoid: '',
          includeSeen: false,
          candidates: [
            { title: 'Past Lives', year: 2023, media: 'movie' },
            { title: 'Our Beloved Summer', year: 2021, media: 'tv' },
            { title: 'Imaginary Seoul Love Story', year: 2022, media: 'movie' },
            { title: 'Inception', year: 2010, media: 'movie' },
          ],
        };
      } else {
        const refs = [...user.matchAll(/^([mt]\d+) \|/gm)].map((m) => m[1]);
        out = {
          intro: 'Voici des histoires tendres venues de Corée.',
          picks: [...refs.slice(0, 4).map((r, i) => ({ ref: r, score: 95 - i * 5, hook: 'Amour au long cours', pitch: `Une histoire qui colle à ta demande — numéro ${i + 1}.` })), { ref: 'm999999', score: 99, hook: 'x', pitch: 'inventé' }],
          followups: ['Plus léger', 'Seulement des séries'],
        };
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }], usage: { prompt_tokens: 1000, completion_tokens: 200 } }));
    });
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv)));
}

function client() {
  let cookie = '';
  return async (method, p, body, { header = true } = {}) => {
    const res = await fetch(base + p, {
      method,
      headers: { 'content-type': 'application/json', ...(header ? { 'x-moviefinder': '1' } : {}), cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let data = null;
    if (res.headers.get('content-type')?.includes('ndjson')) data = text.trim().split('\n').map((l) => JSON.parse(l));
    else {
      try {
        data = JSON.parse(text);
      } catch {}
    }
    return { status: res.status, data, headers: res.headers };
  };
}

const done = (events) => events.find((e) => e.type === 'done') || assert.fail(`pas de fin : ${JSON.stringify(events.at(-1))}`);

before(async () => {
  tmdb = await startMockTmdb(0);
  llm = await startFakeLLM();
  const tmdbBase = `http://127.0.0.1:${tmdb.address().port}`;
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dataDir, APP_SECRET: 'x'.repeat(40), TMDB_API_KEY: 'test-key', TMDB_BASE_URL: tmdbBase, TMDB_IMAGE_BASE: `${tmdbBase}/t/p`, ALLOW_PRIVATE_URLS: 'true', SETUP_CODE: 'code-secret-123' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (d) => (logs += d));
  server.stderr.on('data', (d) => (logs += d));
  for (let i = 0; i < 200; i++) {
    if (server.exitCode !== null) break;
    try {
      if ((await fetch(`${base}/about`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Le serveur n'a pas démarré :\n${logs}`);
});

after(async () => {
  if (server && server.exitCode === null) {
    const exited = new Promise((r) => server.once('exit', r));
    server.kill();
    await exited;
  }
  tmdb?.close();
  llm?.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const admin = client();
const member = client();

test("installation : le code d'installation donne le rôle d'administrateur", async () => {
  const about = await admin('GET', '/about');
  assert.deepEqual(about.data.setup, { codeRequired: true, firstUser: true });
  const bad = await admin('POST', '/auth/register', { email: 'x@example.org', name: 'X', password: 'motdepasse123', setupCode: 'faux' });
  assert.equal(bad.status, 403);
  const r = await admin('POST', '/auth/register', { email: 'admin@example.org', name: 'Admin', password: 'motdepasse123', setupCode: 'code-secret-123' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.user.role, 'admin');
  const m = await member('POST', '/auth/register', { email: 'membre@example.org', name: 'Membre', password: 'motdepasse123', region: 'CH' });
  assert.equal(m.data.user.role, 'user');
  assert.equal(m.data.user.region, 'CH');
  assert.equal((await admin('GET', '/about')).data.setup, null);
});

test('sécurité : en-tête anti-CSRF, routes admin réservées, mots de passe trop courts', async () => {
  assert.equal((await member('POST', '/me/password', { current: 'a', password: 'b' }, { header: false })).status, 403);
  assert.equal((await member('GET', '/admin')).status, 403);
  assert.equal((await client()('GET', '/home')).status, 401);
  const short = await client()('POST', '/auth/register', { email: 'c@example.org', name: 'C', password: 'court' });
  assert.equal(short.status, 400);
  const login = await client()('POST', '/auth/login', { email: 'admin@example.org', password: 'mauvais-mot' });
  assert.equal(login.status, 401);
});

test('mode simple (sans IA) : les contraintes de pays et de type sont respectées', async () => {
  const r = await member('POST', '/search', { prompt: 'Un film coréen', media: 'movie' });
  const s = done(r.data).search;
  assert.ok(s.items.length > 0);
  assert.equal(s.engine, null);
  for (const it of s.items) {
    assert.equal(it.media, 'movie');
    assert.ok(it.countries.includes('KR'), `${it.title} n'est pas coréen`);
  }
  assert.ok(r.data.some((e) => e.type === 'step' && e.step === 'verify'));
});

test("moteur IA : ajout, test, la clé n'est jamais renvoyée", async () => {
  const add = await admin('POST', '/admin/engines', { provider: 'openai_compatible', model: 'fake-1', baseUrl: `http://127.0.0.1:${llm.address().port}/v1`, apiKey: 'sk-test-secret-123456' });
  assert.equal(add.status, 201, JSON.stringify(add.data));
  assert.ok(!JSON.stringify(add.data).includes('sk-test-secret'));
  const overview = await admin('GET', '/admin');
  assert.ok(!JSON.stringify(overview.data).includes('sk-test-secret'));
  assert.equal(overview.data.engines[0].keyHint, '…3456');
  const t = await admin('POST', `/admin/engines/${add.data.id}/test`);
  assert.equal(t.status, 200, JSON.stringify(t.data));
  assert.equal(llmCalls.at(-1).auth, 'Bearer sk-test-secret-123456');
});

test("recherche IA : titres inventés écartés, contraintes appliquées, uniquement des titres réels", async () => {
  llmCalls = [];
  const r = await member('POST', '/search', { prompt: 'Une romance coréenne récente et originale' });
  const s = done(r.data).search;
  assert.equal(llmCalls.length, 2, 'deux appels : comprendre puis choisir');
  assert.ok(s.engine?.includes('fake-1'));
  assert.deepEqual(s.intent.countries, ['KR']);
  assert.deepEqual(s.intent.excludeGenres, ['horror']);
  const gathered = r.data.find((e) => e.type === 'gathered');
  assert.equal(gathered.aiProposed, 4);
  assert.equal(gathered.aiVerified, 3, 'le titre inventé ne passe pas la vérification TMDB');
  assert.ok(s.items.length >= 2);
  for (const it of s.items) {
    assert.ok(it.countries.includes('KR'), `${it.title} n'est pas coréen`);
    assert.ok(it.year >= 2015);
    assert.notEqual(it.ref, 'm999999');
    assert.ok(!it.pitch.includes('—'), 'pas de tiret cadratin');
  }
  assert.ok(!s.items.some((i) => i.title === 'Inception'), 'Inception (américain, 2010) est filtré');
  assert.deepEqual(s.followups, ['Plus léger', 'Seulement des séries']);
  // Le texte de la personne est transmis comme donnée délimitée.
  assert.match(llmCalls[0].user, /"""Une romance coréenne récente et originale"""/);
});

test('avis : un titre adoré nourrit le profil et ne revient plus dans les résultats', async () => {
  const s1 = done((await member('POST', '/search', { prompt: 'Une romance coréenne récente' })).data).search;
  const first = s1.items[0];
  const m = await member('PUT', `/marks/${first.media}/${first.id}`, { rating: 2 });
  assert.deepEqual(m.data.mark, { seen: true, rating: 2, watchlist: false, hidden: false });
  const s2 = done((await member('POST', '/search', { prompt: 'Une romance coréenne récente' })).data).search;
  assert.ok(!s2.items.some((i) => i.ref === first.ref), 'le titre déjà vu est écarté');
  const lib = await member('GET', '/library?list=loved');
  assert.equal(lib.data.items[0].ref, first.ref);
  const taste = await member('GET', '/taste');
  assert.ok(taste.data.genres.some((g) => g.key === 'romance' && g.value > 0));
  const home = await member('GET', '/home');
  assert.ok(home.data.rows.some((r) => r.id === 'trending'));
});

test('affiner : le fil garde les demandes précédentes et ne reprend pas les titres déjà montrés', async () => {
  const s1 = done((await member('POST', '/search', { prompt: 'Une romance coréenne' })).data).search;
  const s2 = done((await member('POST', '/search', { prompt: 'Plutôt des séries', mode: 'refine', parent: s1.id })).data).search;
  assert.equal(s2.thread.length, 2);
  assert.equal(s2.thread[0].prompt, 'Une romance coréenne');
  const shown = new Set(s1.items.map((i) => i.ref));
  assert.ok(!s2.items.some((i) => shown.has(i.ref)));
  const other = client();
  await other('POST', '/auth/register', { email: 'autre@example.org', name: 'Autre', password: 'motdepasse123' });
  assert.equal((await other('GET', `/search/${s1.id}`)).status, 404, 'une recherche reste privée');
});

test('quota : au-delà du plafond quotidien, la recherche continue sans IA', async () => {
  await admin('PATCH', '/admin/settings', { dailyQuota: 1 });
  const q = client();
  await q('POST', '/auth/register', { email: 'quota@example.org', name: 'Quota', password: 'motdepasse123' });
  const a = done((await q('POST', '/search', { prompt: 'Une romance coréenne' })).data);
  assert.ok(a.search.engine);
  assert.deepEqual(a.me.ai.quota, { limit: 1, used: 1 });
  const b = done((await q('POST', '/search', { prompt: 'Une romance coréenne' })).data);
  assert.equal(b.search.engine, null);
  assert.ok(b.search.notes.includes('quota'));
  await admin('PATCH', '/admin/settings', { dailyQuota: 25 });
});

test('fiche, personne et recherche rapide', async () => {
  const t = await admin('GET', '/title/movie/496243');
  assert.equal(t.data.title, 'Parasite');
  assert.equal(t.data.trailer.key, 'dQw4w9WgXcQ');
  assert.ok(t.data.providers.stream.length);
  assert.equal((await member('GET', '/title/movie/abc')).status, 400);
  assert.equal((await member('GET', '/title/movie/123456789')).status, 404);
  const p = await member('GET', '/person/10099');
  assert.ok(p.data.works.length >= 3);
  const quick = await member('GET', '/quick?q=park');
  assert.ok(quick.data.results.some((r) => r.media === 'person'));
});

test("administration : suspendre un compte coupe ses sessions", async () => {
  const victim = client();
  await victim('POST', '/auth/register', { email: 'suspendu@example.org', name: 'S', password: 'motdepasse123' });
  const users = (await admin('GET', '/admin/users?q=suspendu')).data.users;
  await admin('PATCH', `/admin/users/${users[0].id}`, { disabled: true });
  assert.equal((await victim('GET', '/auth/me')).status, 401);
  const relog = await client()('POST', '/auth/login', { email: 'suspendu@example.org', password: 'motdepasse123' });
  assert.equal(relog.status, 403);
});

test("en-têtes de sécurité", async () => {
  const r = await fetch(`http://127.0.0.1:${port}/`);
  const csp = r.headers.get('content-security-policy');
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /frame-src https:\/\/www\.youtube-nocookie\.com/);
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
});

test('premiers pas : une grille de titres connus, puis les choix deviennent des avis', async () => {
  const newbie = client();
  await newbie('POST', '/auth/register', { email: 'nouveau@example.org', name: 'Nouveau', password: 'motdepasse123' });
  const grid = await newbie('GET', '/welcome');
  assert.ok(grid.data.items.length >= 8, 'assez de titres à choisir');
  assert.ok(grid.data.items.some((t) => t.media === 'tv') && grid.data.items.some((t) => t.media === 'movie'), 'films et séries mêlés');
  assert.ok(grid.data.items.every((t) => t.poster && t.ref));
  const [a, b, c] = grid.data.items;
  const r = await newbie('POST', '/welcome', { liked: [a.ref, b.ref, 'x999', "m1'; --"], loved: [c.ref] });
  assert.equal(r.status, 200);
  assert.equal(r.data.saved, 3, 'les références invalides sont ignorées');
  assert.equal(r.data.me.counts.rated, 3);
  assert.equal(r.data.me.counts.loved, 1);
  const again = await newbie('GET', '/welcome');
  assert.ok(!again.data.items.some((t) => [a.ref, b.ref, c.ref].includes(t.ref)), 'les titres choisis ne sont plus proposés');
  assert.equal((await newbie('POST', '/welcome', { liked: Array.from({ length: 130 }, (_, i) => `m${i + 1}`) })).status, 400);
});
