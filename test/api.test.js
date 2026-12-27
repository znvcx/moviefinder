// Parcours de bout en bout : serveur réel, faux TMDB, faux moteur IA compatible OpenAI.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startMockTmdb } from '../scripts/mock-tmdb.mjs';

const root = path.resolve(import.meta.dirname, '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moviefinder-test-'));
// Un port libre, demandé au système (un port tiré au hasard peut être déjà pris).
const port = await new Promise((resolve) => {
  const probe = net.createServer().listen(0, '127.0.0.1', () => {
    const p = probe.address().port;
    probe.close(() => resolve(p));
  });
});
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
      const request = (/User request:\n"""([\s\S]*?)"""/.exec(user) || [])[1] || '';
      if (system.includes('query-understanding') && !/romance/i.test(request)) {
        // Demande quelconque : un plan minimal, avec les plateformes citées.
        out = {
          summary: 'Ta demande.',
          media: /film/i.test(request) ? 'movie' : 'any',
          genres: /thriller/i.test(request) ? ['thriller'] : [],
          countries: /coréen/i.test(request) ? ['KR'] : [],
          platforms: /canal/i.test(request) ? ['Canal+'] : [],
          onMyServices: /mes plateformes/i.test(request),
          candidates: [],
        };
      } else if (system.includes('query-understanding')) {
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
  const call = async (method, p, body, { header = true, headers = {}, raw = null } = {}) => {
    const res = await fetch(base + p, {
      method,
      headers: { 'content-type': raw ? 'application/octet-stream' : 'application/json', ...(header ? { 'x-moviefinder': '1' } : {}), cookie, ...headers },
      body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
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
  call.cookie = () => cookie;
  return call;
}

const done = (events) => events.find((e) => e.type === 'done') || assert.fail(`pas de fin : ${JSON.stringify(events.at(-1))}`);

before(async () => {
  tmdb = await startMockTmdb(0);
  llm = await startFakeLLM();
  const tmdbBase = `http://127.0.0.1:${tmdb.address().port}`;
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dataDir, APP_SECRET: 'x'.repeat(40), TMDB_API_KEY: 'test-key', TMDB_BASE_URL: tmdbBase, TMDB_IMAGE_BASE: `${tmdbBase}/t/p`, ALLOW_PRIVATE_URLS: 'true', SETUP_CODE: 'code-secret-123', SSO_HEADER: 'ynh_user', SSO_EMAIL_HEADER: 'ynh_user_email', SSO_NAME_HEADER: 'ynh_user_fullname', SSO_ADMINS: 'chef', SSO_PORTAL_URL: 'https://exemple.org/yunohost/sso/' },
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

/** Compte ouvert par le portail (SSO) : comme derrière SSOwat, chaque requête porte l'identifiant. */
function ssoClient(login) {
  const c = client();
  return (method, p, body, opts = {}) => c(method, p, body, { ...opts, headers: { ynh_user: login, ynh_user_email: `${login}@example.org`, ...opts.headers } });
}

test('référencement : pages publiques en HTML, plan du site et fiches privées', async () => {
  const origin = new URL(base).origin;
  for (const [route, heading] of [['/', 'MovieFinder'], ['/a-propos', 'À propos de MovieFinder'], ['/changelog', 'Change Logs']]) {
    const res = await fetch(`${origin}${route}?source=test`);
    const html = await res.text();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-robots-tag'), null);
    assert.ok(html.includes(`<link rel="canonical" href="${origin}${route}">`));
    assert.ok(html.includes(`<meta property="og:url" content="${origin}${route}">`));
    assert.match(html, new RegExp(`<h1[^>]*>${heading}</h1>`));
    assert.ok(html.includes('<a href="a-propos">'));
  }
  const robots = await (await fetch(`${origin}/robots.txt`)).text();
  assert.ok(robots.includes(`Sitemap: ${origin}/sitemap.xml`));
  const sitemap = await (await fetch(`${origin}/sitemap.xml`)).text();
  assert.deepEqual([...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]), [`${origin}/`, `${origin}/a-propos`, `${origin}/changelog`]);
  for (const path of ['/t/movie/496243', '/t/tv/1396']) {
    const detail = await fetch(origin + path);
    assert.equal(detail.status, 200);
    assert.equal(detail.headers.get('x-robots-tag'), 'noindex');
    const html = await detail.text();
    assert.ok(html.includes('<base href="/">'));
    assert.ok(!html.includes('rel="canonical"'));
    assert.match(html, /Connecte-toi pour consulter cette fiche/);
  }
  const invalid = await fetch(`${origin}/t/movie/abc`);
  assert.equal(invalid.status, 404);
  assert.equal(invalid.headers.get('x-robots-tag'), 'noindex');
  assert.equal((await client()('GET', '/title/movie/496243')).status, 401);
});

test("installation : le code d'installation donne le rôle d'administrateur", async () => {
  const about = await admin('GET', '/about');
  assert.deepEqual(about.data.setup, { codeRequired: true, firstUser: true });
  const bad = await admin('POST', '/auth/register', { email: 'x@example.org', name: 'X', password: 'motdepasse-solide-42', setupCode: 'faux' });
  assert.equal(bad.status, 403);
  const r = await admin('POST', '/auth/register', { email: 'admin@example.org', name: 'Admin', password: 'motdepasse-solide-42', setupCode: 'code-secret-123' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.user.role, 'admin');
  const m = await member('POST', '/auth/register', { email: 'membre@example.org', name: 'Membre', password: 'motdepasse-solide-42', region: 'CH' });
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

test('avis : un coup de cœur nourrit le profil et ne revient plus dans les résultats', async () => {
  const s1 = done((await member('POST', '/search', { prompt: 'Une romance coréenne récente' })).data).search;
  const first = s1.items[0];
  const m = await member('PUT', `/marks/${first.media}/${first.id}`, { rating: 9 });
  assert.deepEqual(m.data.mark, { seen: true, rating: 9, watchlist: false, hidden: false });
  const s2 = done((await member('POST', '/search', { prompt: 'Une romance coréenne récente' })).data).search;
  assert.ok(!s2.items.some((i) => i.ref === first.ref), 'le titre déjà vu est écarté');
  const lib = await member('GET', '/library?list=loved');
  assert.equal(lib.data.items[0].ref, first.ref);
  const taste = await member('GET', '/taste');
  assert.ok(taste.data.genres.some((g) => g.key === 'romance' && g.value > 0));
  const home = await member('GET', '/home');
  assert.ok(home.data.rows.some((r) => r.id === 'trending'));
});

test('notes : les bornes sont de vrais avis et seul null retire la note', async () => {
  const u = ssoClient('numeric-ratings');
  for (const rating of [-1, 11, 3.5, '8']) {
    assert.equal((await u('PUT', '/marks/movie/129', { rating })).status, 400);
  }
  await u('PUT', '/marks/movie/129', { watchlist: true });
  const zero = await u('PUT', '/marks/movie/129', { rating: 0 });
  assert.deepEqual(zero.data.mark, { seen: true, rating: 0, watchlist: false, hidden: false });
  assert.equal((await u('GET', '/library?list=disliked')).data.items[0].mark.rating, 0);
  const negative = (await u('GET', '/taste')).data.genres;
  assert.ok(negative.some((g) => g.value < 0));
  await u('PUT', '/marks/movie/129', { rating: 5 });
  const neutral = (await u('GET', '/taste')).data;
  assert.equal(neutral.rated, 1);
  assert.deepEqual(neutral.genres, []);
  await u('PUT', '/marks/movie/129', { rating: 6 });
  const mild = (await u('GET', '/taste')).data.genres[0].value;
  await u('PUT', '/marks/movie/129', { rating: 10 });
  assert.ok((await u('GET', '/taste')).data.genres[0].value > mild);
  const exported = (await u('GET', '/me/export')).data;
  assert.equal(exported.ratingScale, 10);
  assert.equal(exported.marks[0].rating, 10);
  const clear = await u('PUT', '/marks/movie/129', { rating: null });
  assert.equal(clear.data.mark.rating, null);
  assert.equal(clear.data.mark.seen, true);
});

test('affiner : le fil garde les demandes précédentes et ne reprend pas les titres déjà montrés', async () => {
  const s1 = done((await member('POST', '/search', { prompt: 'Une romance coréenne' })).data).search;
  const s2 = done((await member('POST', '/search', { prompt: 'Plutôt des séries', mode: 'refine', parent: s1.id })).data).search;
  assert.equal(s2.thread.length, 2);
  assert.equal(s2.thread[0].prompt, 'Une romance coréenne');
  const shown = new Set(s1.items.map((i) => i.ref));
  assert.ok(!s2.items.some((i) => shown.has(i.ref)));
  const other = client();
  await other('POST', '/auth/register', { email: 'autre@example.org', name: 'Autre', password: 'motdepasse-solide-42' });
  assert.equal((await other('GET', `/search/${s1.id}`)).status, 404, 'une recherche reste privée');
});

test('quota : au-delà du plafond quotidien, la recherche continue sans IA', async () => {
  await admin('PATCH', '/admin/settings', { dailyQuota: 1 });
  const q = client();
  await q('POST', '/auth/register', { email: 'quota@example.org', name: 'Quota', password: 'motdepasse-solide-42' });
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
  assert.equal(t.data.trailer, 'dQw4w9WgXcQ');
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
  await victim('POST', '/auth/register', { email: 'suspendu@example.org', name: 'S', password: 'motdepasse-solide-42' });
  const users = (await admin('GET', '/admin/users?q=suspendu')).data.users;
  await admin('PATCH', `/admin/users/${users[0].id}`, { disabled: true });
  assert.equal((await victim('GET', '/auth/me')).status, 401);
  const relog = await client()('POST', '/auth/login', { email: 'suspendu@example.org', password: 'motdepasse-solide-42' });
  assert.equal(relog.status, 403);
});

test("administration : la recherche de comptes échappe % et _ dans LIKE", async () => {
  const special = client();
  await special('POST', '/auth/register', { email: 'avec_tiret@example.org', name: 'A_B%C', password: 'motdepasse-solide-42' });
  assert.equal((await admin('GET', '/admin/users?q=%25')).data.users.length, 1);
  assert.equal((await admin('GET', '/admin/users?q=_')).data.users.length, 1);
  assert.equal((await admin('GET', '/admin/users?q=avec_tiret')).data.users.length, 1);
});

test("import : le gros corps n'est pas lu avant la session et l'en-tête", async () => {
  // JSON invalide de plus de 64 ko : s'il était lu, la réponse serait 400 (JSON invalide).
  const body = '{' + 'x'.repeat(200_000);
  const post = (headers) => fetch(`${base}/me/import`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });
  assert.equal((await post({ 'x-moviefinder': '1' })).status, 401);
  assert.equal((await post({})).status, 403);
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
  await newbie('POST', '/auth/register', { email: 'nouveau@example.org', name: 'Nouveau', password: 'motdepasse-solide-42' });
  const grid = await newbie('GET', '/welcome');
  assert.ok(grid.data.items.length >= 8, 'assez de titres à choisir');
  assert.ok(grid.data.items.some((t) => t.media === 'tv') && grid.data.items.some((t) => t.media === 'movie'), 'films et séries mêlés');
  assert.ok(grid.data.items.every((t) => t.poster && t.ref));
  const [a, b, c] = grid.data.items;
  const r = await newbie('POST', '/welcome', { rated: [{ ref: a.ref, rating: 0 }, { ref: b.ref, rating: 5 }, { ref: c.ref, rating: 9 }, { ref: 'x999', rating: 8 }, { ref: c.ref, rating: 11 }] });
  assert.equal(r.status, 200);
  assert.equal(r.data.saved, 3, 'les références invalides sont ignorées');
  assert.equal(r.data.me.counts.rated, 3);
  assert.equal(r.data.me.counts.loved, 1);
  const again = await newbie('GET', '/welcome');
  assert.ok(!again.data.items.some((t) => [a.ref, b.ref, c.ref].includes(t.ref)), 'les titres choisis ne sont plus proposés');
  assert.equal((await newbie('POST', '/welcome', { liked: Array.from({ length: 130 }, (_, i) => `m${i + 1}`) })).status, 400);
});

// ---------------------------------------------------------------- plateformes, import, listes, partage, SSO, contrôle parental

test('plateformes : choix dans les réglages, « sur mes plateformes » et « sur Canal+ » deviennent des contraintes', async () => {
  const list = await member('GET', '/providers');
  assert.ok(list.data.providers.some((p) => p.name === 'Netflix'));
  // La personne vit en Suisse dans ce test : on la remet en France, là où le faux TMDB a des offres.
  const me = await member('PATCH', '/me', { region: 'FR', providers: [8, '8', -3, 'x'] });
  assert.deepEqual(me.data.user.providers, [8]);
  const s = done((await member('POST', '/search', { prompt: 'Un film coréen sur mes plateformes', media: 'movie' })).data).search;
  assert.ok(s.items.length > 0);
  assert.ok(s.chips.some((c) => c.kind === 'provider'));
  for (const it of s.items) assert.ok(it.onMine.some((p) => p.id === 8), `${it.title} n'est pas sur Netflix`);
  const canal = done((await member('POST', '/search', { prompt: 'Un thriller sur Canal+', media: 'movie' })).data).search;
  assert.deepEqual(canal.intent.providers.map((p) => p.id), [381]);
  const t = await member('GET', `/title/${canal.items[0].media}/${canal.items[0].id}`);
  assert.ok(t.data.providers.stream.some((p) => p.id === 381));
  const home = await member('GET', '/home');
  assert.ok(home.data.rows.some((r) => r.id === 'on-mine'), 'rangée « Sur tes plateformes »');
  assert.ok(home.data.rows.some((r) => r.id === 'soon'), 'rangée « Bientôt »');
});

test('import : Letterboxd, IMDb et CSV libre, sans écraser les avis existants', async () => {
  // Comptes créés par le portail : la limite d'inscriptions par adresse IP ne s'applique pas.
  const u = ssoClient('import');
  await u('PUT', '/marks/movie/680', { rating: 0 });
  const files = [
    { name: 'ratings.csv', text: 'Date,Name,Year,Letterboxd URI,Rating\n2024-01-02,Parasite,2019,https://boxd.it/a,5\n2024-01-03,Pulp Fiction,1994,https://boxd.it/b,5\n2024-01-04,Film Imaginaire,2001,https://boxd.it/c,4\n' },
    { name: 'watchlist.csv', text: 'Date,Name,Year,Letterboxd URI\n2024-02-01,Dune,2021,https://boxd.it/d\n' },
    { name: 'imdb.csv', text: 'Const,Your Rating,Date Rated,Title,Original Title,URL,Title Type,IMDb Rating,Runtime (mins),Year\ntt0001396,7,2023-05-01,Breaking Bad,Breaking Bad,x,TV Series,9.5,49,2008\n' },
    { name: 'mes-films.csv', text: 'titre;année;note\n"Le Voyage de Chihiro";2001;9\nInception;2010;3\n' },
    { name: 'lists/a-revoir.csv', text: 'Letterboxd list export v7\nDate,Name,Tags,URL,Description\n2024-01-01,À revoir,,https://boxd.it/l,\n\nPosition,Name,Year,URL,Description\n1,Old Boy,2003,https://boxd.it/o,\n' },
  ];
  const r = await u('POST', '/me/import', { files });
  const end = r.data.find((e) => e.type === 'done') || assert.fail(JSON.stringify(r.data));
  assert.equal(end.stats.rated, 4, 'Parasite, Breaking Bad, Chihiro, Inception');
  assert.equal(end.stats.kept, 1, 'Pulp Fiction était déjà noté');
  assert.equal(end.stats.watchlist, 1);
  assert.equal(end.stats.lists, 1);
  assert.deepEqual(end.missing, ['Film Imaginaire (2001)']);
  const loved = (await u('GET', '/library?list=loved')).data.items.map((i) => i.title).sort();
  assert.deepEqual(loved, ['Le Voyage de Chihiro', 'Parasite']);
  const disliked = (await u('GET', '/library?list=disliked')).data.items.map((i) => i.title).sort();
  assert.deepEqual(disliked, ['Inception', 'Pulp Fiction']);
  assert.equal((await u('GET', '/library?list=liked')).data.items[0].title, 'Breaking Bad');
  const lists = (await u('GET', '/lists')).data.lists;
  assert.equal(lists[0].name, 'À revoir');
  assert.equal(lists[0].count, 1);
  // L'export se réimporte : rien de neuf, tout est gardé.
  const exported = await fetch(base + '/me/export', { headers: { cookie: '' } });
  assert.equal(exported.status, 401);
  assert.equal((await u('POST', '/me/import', { files: [{ name: 'vide.csv', text: 'a,b\n1,2' }] })).status, 400);
});

test('listes personnelles : créer, ajouter depuis une fiche, renommer, retirer, supprimer', async () => {
  const c = await member('POST', '/lists', { name: '  Pour Noël  ', item: { media: 'movie', id: 129 } });
  assert.equal(c.status, 201);
  const id = c.data.list.id;
  assert.equal(c.data.list.name, 'Pour Noël');
  assert.equal(c.data.list.count, 1);
  await member('PUT', `/lists/${id}/items/tv/1396`);
  const mine = (await member('GET', '/lists')).data.lists.find((x) => x.id === id);
  assert.equal(mine.count, 2);
  assert.equal(mine.posters.length, 2);
  const t = await member('GET', '/title/tv/1396');
  assert.ok(t.data.lists.find((l) => l.id === id).has);
  await member('PATCH', `/lists/${id}`, { name: 'Vacances' });
  let l = (await member('GET', `/lists/${id}`)).data;
  assert.equal(l.name, 'Vacances');
  assert.equal(l.items.length, 2);
  await member('DELETE', `/lists/${id}/items/movie/129`);
  l = (await member('GET', `/lists/${id}`)).data;
  assert.deepEqual(l.items.map((i) => i.ref), ['t1396']);
  assert.equal((await admin('GET', `/lists/${id}`)).status, 404, 'une liste reste privée');
  assert.equal((await member('POST', '/lists', { name: '   ' })).status, 400);
  await member('DELETE', `/lists/${id}`);
  assert.equal((await member('GET', `/lists/${id}`)).status, 404);
});

test('partage : un lien public en lecture seule, révocable', async () => {
  const s = done((await member('POST', '/search', { prompt: 'Une romance coréenne' })).data).search;
  const sh = await member('POST', '/shares', { kind: 'search', target: s.id });
  assert.equal(sh.status, 201);
  const again = await member('POST', '/shares', { kind: 'search', target: s.id });
  assert.equal(again.data.token, sh.data.token, 'même lien pour la même recherche');
  const visitor = client();
  const pub = await visitor('GET', `/shared/${sh.data.token}`);
  assert.equal(pub.status, 200);
  assert.equal(pub.data.owner, 'Membre');
  assert.equal(pub.data.items.length, s.items.length);
  assert.ok(!JSON.stringify(pub.data).includes('membre@example.org'), "l'adresse ne fuit pas");
  assert.equal((await admin('POST', '/shares', { kind: 'search', target: s.id })).status, 404, 'on ne partage que ce qui est à soi');
  const title = await member('POST', '/shares', { kind: 'title', target: 'm496243' });
  assert.equal((await visitor('GET', `/shared/${title.data.token}`)).data.items[0].title, 'Parasite');
  await member('DELETE', `/shares/${sh.data.token}`);
  assert.equal((await visitor('GET', `/shared/${sh.data.token}`)).status, 404);
});

test("mot de passe oublié : l'administrateur crée un lien à usage unique", async () => {
  const u = ssoClient('oubli');
  await u('POST', '/me/password', { password: 'motdepasse-solide-42' });
  const other = client();
  assert.equal((await other('POST', '/auth/login', { email: 'oubli@example.org', password: 'motdepasse-solide-42' })).status, 200);
  const id = (await admin('GET', '/admin/users?q=oubli')).data.users[0].id;
  assert.equal((await member('POST', `/admin/users/${id}/reset-link`)).status, 403);
  const link = await admin('POST', `/admin/users/${id}/reset-link`);
  const token = link.data.path.split('/').pop();
  const visitor = client();
  assert.equal((await visitor('GET', `/auth/reset/${token}`)).data.email, 'oubli@example.org');
  assert.equal((await visitor('POST', '/auth/reset', { token, password: 'court' })).status, 400);
  const ok = await visitor('POST', '/auth/reset', { token, password: 'nouveau-mot-de-passe' });
  assert.equal(ok.status, 200);
  assert.equal((await other('GET', '/auth/me')).status, 401, 'les anciennes sessions sont fermées');
  assert.equal((await visitor('POST', '/auth/reset', { token, password: 'encore-un-autre' })).status, 404, 'usage unique');
  assert.equal((await client()('POST', '/auth/login', { email: 'oubli@example.org', password: 'nouveau-mot-de-passe' })).status, 200);
});

test('portail (SSO) : compte créé à la première visite, ancien compte rattaché par mot de passe, déconnexion suivie', async () => {
  const sso = client();
  const h = { ynh_user: 'chef', ynh_user_email: 'chef@exemple.org', ynh_user_fullname: Buffer.from('Chéf Portail', 'utf8').toString('latin1') };
  const me = await sso('GET', '/auth/me', undefined, { headers: h });
  assert.equal(me.status, 200);
  assert.equal(me.data.user.name, 'Chéf Portail');
  assert.equal(me.data.user.role, 'admin', 'nommé par SSO_ADMINS');
  assert.equal(me.data.user.sso, true);
  assert.equal(me.data.user.hasPassword, false);
  assert.equal(me.data.instance.portal, 'https://exemple.org/yunohost/sso/');
  // Un compte du portail peut se donner un mot de passe sans l'ancien.
  assert.equal((await sso('POST', '/me/password', { password: 'mot-de-passe-portail' }, { headers: h })).status, 200);
  // Déconnecté du portail (plus d'en-tête) : la session ouverte par le portail se ferme.
  assert.equal((await sso('GET', '/auth/me')).status, 401);
  assert.equal((await client()('POST', '/auth/login', { email: 'chef@exemple.org', password: 'mot-de-passe-portail' })).status, 200, 'son mot de passe marche hors du portail');

  // Même adresse qu'un compte classique : pas de rattachement d'office (l'adresse n'a jamais été vérifiée).
  const p = client();
  const ph = { headers: { ynh_user: 'membre', ynh_user_email: 'membre@example.org' } };
  const fresh = await p('GET', '/auth/me', undefined, ph);
  assert.notEqual(fresh.data.user.name, 'Membre');
  assert.equal(fresh.data.user.noEmail, true);
  assert.equal((await p('POST', '/me/link', { email: 'membre@example.org', password: 'mauvais-mot' }, ph)).status, 400);
  await p('PUT', '/marks/movie/27205', { watchlist: true }, ph);
  const linked = await p('POST', '/me/link', { email: 'membre@example.org', password: 'motdepasse-solide-42' }, ph);
  assert.equal(linked.status, 200, JSON.stringify(linked.data));
  assert.equal(linked.data.user.name, 'Membre');
  assert.equal(linked.data.user.sso, true);
  assert.equal((await p('GET', '/auth/me', undefined, ph)).data.user.email, 'membre@example.org');
  assert.ok((await member('GET', '/library?list=watchlist')).data.items.some((i) => i.id === 27205), 'ce qui a été fait par le portail rejoint l’ancien compte');
  assert.equal((await client()('POST', '/auth/login', { email: 'membre@example.org', password: 'motdepasse-solide-42' })).status, 200, 'le mot de passe marche toujours');
  assert.equal((await member('POST', '/me/password', { password: 'sans-ancien-mdp' })).status, 400);
  assert.equal((await client()('GET', '/auth/me', undefined, { headers: { ynh_user: '../x;y' } })).status, 401, 'identifiant invalide ignoré');

  // Un compte portail suspendu ne conserve pas la session précédente du navigateur.
  const blockedSso = client();
  assert.equal((await blockedSso('GET', '/auth/me', undefined, { headers: { ynh_user: 'bloque' } })).status, 200);
  const blockedUser = (await admin('GET', '/admin/users?q=bloque')).data.users[0];
  await admin('PATCH', `/admin/users/${blockedUser.id}`, { disabled: true });
  const other = client();
  assert.equal((await other('GET', '/auth/me', undefined, { headers: { ynh_user: 'autre_sso' } })).status, 200);
  assert.equal((await other('GET', '/auth/me', undefined, { headers: { ynh_user: 'bloque' } })).status, 401);
  assert.equal((await other('GET', '/auth/me')).status, 401, 'session précédente fermée');
});

test('contrôle parental : un compte limité ne voit que des titres de son âge', async () => {
  const kid = ssoClient('enfant');
  await kid('GET', '/auth/me');
  await kid('PUT', '/marks/movie/670', { watchlist: true });
  await kid('PUT', '/marks/movie/129', { watchlist: true });
  const kidList = (await kid('POST', '/lists', { name: 'Mes films', item: { media: 'movie', id: 670 } })).data.list;
  await kid('PUT', `/lists/${kidList.id}/items/movie/129`);
  const id = (await admin('GET', '/admin/users?q=enfant')).data.users[0].id;
  assert.equal((await admin('PATCH', `/admin/users/${id}`, { maxAge: 7 })).status, 400);
  await admin('PATCH', `/admin/users/${id}`, { maxAge: 10 });
  assert.equal((await kid('GET', '/auth/me')).data.user.maxAge, 10);
  assert.equal((await kid('PATCH', '/me', { maxAge: null })).data.user.maxAge, 10, 'la personne ne peut pas lever la limite');
  assert.equal((await kid('GET', '/title/movie/670')).status, 403, 'Old Boy (16 ans) est bloqué');
  assert.equal((await kid('GET', '/title/movie/129')).status, 200, 'Chihiro (tous publics) passe');
  const lib = await kid('GET', '/library?list=watchlist');
  assert.deepEqual(lib.data.items.map((i) => i.id), [129], 'la bibliothèque filtre par âge');
  const listRes = await kid('GET', `/lists/${kidList.id}`);
  assert.deepEqual(listRes.data.items.map((i) => i.id), [129], 'la liste personnelle filtre par âge');
  const s = done((await kid('POST', '/search', { prompt: 'Un film coréen', media: 'movie' })).data).search;
  assert.ok(!s.items.some((i) => [670, 496243, 290098].includes(i.id)), 'aucun titre classé au-dessus de 10 ans');
  const home = await kid('GET', '/home');
  const shown = home.data.rows.flatMap((r) => r.items.map((i) => i.id));
  assert.ok(!shown.includes(670) && !shown.includes(1396));
  const quick = await kid('GET', '/quick?q=old');
  assert.ok(!quick.data.results.some((r) => r.id === 670));
});

test('sagas, retour sur les suggestions, consommation et sauvegarde', async () => {
  const t = await member('GET', '/title/movie/438631');
  assert.equal(t.data.saga.name, 'Dune - Saga');
  assert.deepEqual(t.data.saga.parts.map((p) => p.id), [438631, 693134], 'dans l’ordre de sortie');
  const s = done((await member('POST', '/search', { prompt: 'Une romance coréenne récente', media: 'any' })).data).search;
  const it = s.items.find((i) => i.ref !== undefined);
  await member('PUT', `/marks/${it.media}/${it.id}`, { rating: 0 });
  const hist = (await member('GET', '/search')).data.searches.find((x) => x.id === s.id);
  assert.equal(hist.feedback.disliked, 1);
  const usage = await admin('GET', '/admin/usage');
  assert.equal(usage.data.months.length, 12);
  assert.ok(usage.data.people.some((p) => p.name === 'Membre' && p.calls > 0));
  assert.equal((await client()('POST', '/admin/backup', {})).status, 401);
  assert.equal((await admin('POST', '/admin/backup', { password: 'faux' })).status, 403, 'mot de passe redemandé');
  const backup = await fetch(base + '/admin/backup', { method: 'POST', headers: { 'content-type': 'application/json', 'x-moviefinder': '1', cookie: admin.cookie() }, body: JSON.stringify({ password: 'motdepasse-solide-42' }) });
  assert.equal(backup.status, 200);
  assert.equal(Buffer.from(await backup.arrayBuffer()).subarray(0, 15).toString(), 'SQLite format 3');
  assert.equal((await admin('POST', '/admin/restore', undefined, { raw: Buffer.from('pas une base') })).status, 403);
  const oversizedStatus = await new Promise((resolve, reject) => {
    const req = http.request(base + '/admin/restore', {
      method: 'POST',
      headers: {
        'content-type': 'application/octet-stream',
        'content-length': String(300 * 1024 * 1024),
        'x-moviefinder': '1',
        cookie: admin.cookie(),
      },
    }, (res) => {
      res.resume();
      res.on('end', () => {
        req.destroy();
        resolve(res.statusCode);
      });
    });
    req.on('error', reject);
    req.flushHeaders();
  });
  assert.equal(oversizedStatus, 403, 'le mot de passe doit être vérifié avant la lecture du corps binaire');
  const bad = await admin('POST', '/admin/restore', undefined, { raw: Buffer.from('pas une base'), headers: { 'x-mf-password': encodeURIComponent('motdepasse-solide-42') } });
  assert.equal(bad.status, 400);
});

test('compte : changer d’adresse, de mot de passe, voir et fermer ses appareils, supprimer', async () => {
  const a = client();
  const b = client();
  assert.equal((await a('POST', '/auth/register', { email: 'motdepasse@example.org', name: 'Faible', password: 'azertyuiop123' })).status, 400, 'mot de passe trop courant');
  assert.equal((await a('POST', '/auth/register', { email: 'claude.dupont@example.org', name: 'Claude', password: 'claude.dupont-2024' })).status, 400, 'reprend l’adresse');
  assert.equal((await a('POST', '/auth/register', { email: 'compte@example.org', name: 'Compte', password: 'un-mot-de-passe-solide' })).status, 201);
  assert.equal((await b('POST', '/auth/login', { email: 'compte@example.org', password: 'un-mot-de-passe-solide' }, { headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/605.1' } })).status, 200);

  // Appareils
  const list = (await a('GET', '/me/sessions')).data.sessions;
  assert.equal(list.length, 2);
  assert.equal(list.filter((x) => x.current).length, 1);
  const phone = list.find((x) => !x.current);
  assert.equal(phone.device, 'Safari · iOS');
  assert.equal((await a('DELETE', `/me/sessions/${list.find((x) => x.current).id}`)).status, 400);
  assert.equal((await member('DELETE', `/me/sessions/${phone.id}`)).status, 404, 'les appareils des autres sont hors d’atteinte');
  assert.equal((await a('DELETE', `/me/sessions/${phone.id}`)).status, 200);
  assert.equal((await b('GET', '/auth/me')).status, 401);

  // Adresse e-mail
  await b('POST', '/auth/login', { email: 'compte@example.org', password: 'un-mot-de-passe-solide' });
  assert.equal((await a('POST', '/me/email', { email: 'nouvelle@example.org', current: 'faux' })).status, 400);
  assert.equal((await a('POST', '/me/email', { email: 'membre@example.org', current: 'un-mot-de-passe-solide' })).status, 409);
  assert.equal((await a('POST', '/me/email', { email: 'pas-une-adresse', current: 'un-mot-de-passe-solide' })).status, 400);
  const changed = await a('POST', '/me/email', { email: 'Nouvelle@Example.org', current: 'un-mot-de-passe-solide' });
  assert.equal(changed.status, 200);
  assert.equal(changed.data.user.email, 'nouvelle@example.org');
  assert.equal(changed.data.revoked, 1);
  assert.equal((await b('GET', '/auth/me')).status, 401, 'les autres appareils sont déconnectés');
  assert.equal((await client()('POST', '/auth/login', { email: 'compte@example.org', password: 'un-mot-de-passe-solide' })).status, 401);
  assert.equal((await client()('POST', '/auth/login', { email: 'nouvelle@example.org', password: 'un-mot-de-passe-solide' })).status, 200);

  // Mot de passe
  assert.equal((await a('POST', '/me/password', { current: 'un-mot-de-passe-solide', password: 'un-mot-de-passe-solide' })).status, 400, 'identique');
  assert.equal((await a('POST', '/me/password', { current: 'un-mot-de-passe-solide', password: '1234567890' })).status, 400, 'trop courant');
  assert.equal((await a('POST', '/me/password', { current: 'un-mot-de-passe-solide', password: 'autre-phrase-de-passe' })).status, 200);

  // Profil
  const prof = await a('PATCH', '/me', { name: 'Compte renommé', region: 'BE', language: 'fr-BE' });
  assert.equal(prof.data.user.name, 'Compte renommé');
  assert.equal(prof.data.user.region, 'BE');

  // Suppression
  assert.equal((await a('DELETE', '/me', { password: 'faux' })).status, 400);
  assert.equal((await a('DELETE', '/me', { password: 'autre-phrase-de-passe' })).status, 200);
  assert.equal((await a('GET', '/auth/me')).status, 401);
  assert.equal((await admin('GET', '/admin/users?q=nouvelle')).data.users.length, 0, 'le compte n’existe plus');
});

test('addon Stremio : adresse secrète, rangées en identifiants IMDb, recherche IA lancée une seule fois', async () => {
  const s = ssoClient('spectateur');
  assert.equal((await s('GET', '/me/stremio')).data.url, null, 'désactivé par défaut');
  const url = (await s('POST', '/me/stremio')).data.url;
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/stremio\/[\w-]{20,}\/manifest\.json$/);
  assert.equal((await s('GET', '/me/stremio')).data.url, url, "l'adresse se réaffiche");
  const root = url.replace(/manifest\.json$/, '');
  const get = async (p) => {
    const res = await fetch(root + p);
    return { status: res.status, headers: res.headers, data: await res.json() };
  };

  const man = await get('manifest.json');
  assert.equal(man.status, 200);
  const { name: person } = (await s('GET', '/auth/me')).data.user;
  assert.ok(man.data.name.endsWith(` · ${person}`), "le nom de l'addon dit à qui il est");
  assert.equal(man.headers.get('access-control-allow-origin'), '*');
  assert.deepEqual(man.data.resources, ['catalog', 'stream']);
  const ids = man.data.catalogs.map((c) => `${c.type}/${c.id}`);
  for (const id of ['movie/mf.for-you', 'series/mf.watchlist', 'movie/mf.search', 'series/mf.search']) assert.ok(ids.includes(id), id);
  assert.ok(man.data.catalogs.find((c) => c.id === 'mf.search').extra.some((e) => e.name === 'search' && e.isRequired));

  // « À voir » et listes : les titres sont désignés par leur identifiant IMDb.
  await s('PUT', '/marks/movie/496243', { watchlist: true });
  const wl = await get('catalog/movie/mf.watchlist.json');
  assert.equal(wl.data.metas[0].id, 'tt0496243');
  assert.equal(wl.data.metas[0].type, 'movie');
  assert.equal(wl.data.metas[0].name, 'Parasite');
  assert.match(wl.data.metas[0].poster, /\/t\/p\/w342\//);
  assert.equal((await get('catalog/series/mf.watchlist.json')).data.metas.length, 0, 'un film ne va pas dans les séries');
  assert.equal((await get('catalog/movie/mf.watchlist/skip=100.json')).data.metas.length, 0);
  const list = { data: (await s('POST', '/lists', { name: 'Pour Noël' })).data.list };
  await s('PUT', `/lists/${list.data.id}/items/movie/496243`);
  assert.ok((await get('manifest.json')).data.catalogs.some((c) => c.id === `mf.list.${list.data.id}` && c.name === `${person} · Pour Noël` && c.type === 'movie'));
  assert.ok((await get('manifest.json')).data.catalogs.every((c) => c.name.startsWith(`${person} · `)), 'toutes les rangées portent le nom du compte');
  assert.equal((await get(`catalog/movie/mf.list.${list.data.id}.json`)).data.metas[0].id, 'tt0496243');
  assert.equal((await get('catalog/movie/mf.for-you.json')).status, 200);

  // Recherche tapée dans Stremio : films et séries demandés en même temps, une seule recherche faite.
  const before = (await s('GET', '/search')).data.searches.length;
  const extra = `search=${encodeURIComponent('Une romance coréenne & tendre, façon Mr. Kim')}.json`;
  const [movies, shows] = await Promise.all([get(`catalog/movie/mf.search/${extra}`), get(`catalog/series/mf.search/${extra}`)]);
  const metas = [...movies.data.metas, ...shows.data.metas];
  assert.ok(metas.length > 0, 'des résultats');
  assert.ok(metas.every((m) => /^tt\d+$/.test(m.id)));
  assert.ok(movies.data.metas.every((m) => m.type === 'movie') && shows.data.metas.every((m) => m.type === 'series'));
  assert.ok(metas.some((m) => m.description?.includes('colle à ta demande')), "l'argument de l'IA sert de résumé");
  const history = (await s('GET', '/search')).data.searches;
  assert.equal(history.length, before + 1, 'une seule recherche, gardée dans l’historique');
  assert.equal(history[0].prompt, 'Une romance coréenne & tendre, façon Mr. Kim');
  const last = await get('catalog/movie/mf.last-search.json');
  assert.deepEqual(last.data.metas.map((m) => m.id), movies.data.metas.map((m) => m.id));

  // Économie d'IA : un titre exact, un mot isolé ou une phrase déjà cherchée ne relancent pas l'IA.
  const calls = llmCalls.length;
  const count = async () => (await s('GET', '/search')).data.searches.length;
  const n = await count();
  assert.equal((await get(`catalog/movie/mf.search/search=Parasite.json`)).data.metas.length, 0, 'un titre : Stremio le trouve sans nous');
  assert.equal((await get(`catalog/movie/mf.search/search=${encodeURIComponent('Inception')}.json`)).data.metas.length, 0);
  const again = await get(`catalog/series/mf.search/search=${encodeURIComponent('une romance  coréenne & tendre, façon MR KIM !')}.json`);
  assert.deepEqual(again.data.metas.map((m) => m.id), shows.data.metas.map((m) => m.id), 'même phrase : mêmes résultats');
  assert.equal(llmCalls.length, calls, "aucun appel à l'IA");
  assert.equal(await count(), n);
  // Frappe en cours : seule la phrase finale part à l'IA.
  const typed = ['Un thriller coréen', 'Un thriller coréen sombre'];
  const [partial, final] = await Promise.all([get(`catalog/movie/mf.search/search=${encodeURIComponent(typed[0])}.json`), new Promise((r) => setTimeout(r, 300)).then(() => get(`catalog/movie/mf.search/search=${encodeURIComponent(typed[1])}.json`))]);
  assert.equal(partial.data.metas.length, 0);
  assert.equal(partial.data.cacheMaxAge, 0, "le début de frappe n'est pas gardé par Stremio");
  assert.equal(await count(), n + 1);
  assert.equal((await s('GET', '/search')).data.searches[0].prompt, typed[1]);
  assert.equal(final.status, 200);

  // Nouvelle adresse : l'ancienne ne marche plus ; désactivé : plus rien.
  const renewed = (await s('POST', '/me/stremio')).data.url;
  assert.notEqual(renewed, url);
  assert.equal((await get('manifest.json')).status, 404);
  assert.equal((await fetch(renewed)).status, 200);
  await s('DELETE', '/me/stremio');
  assert.equal((await fetch(renewed)).status, 404);
  assert.equal((await fetch(root.replace(/[\w-]+\/$/, 'pas-un-jeton/') + 'manifest.json')).status, 404);
});

test('addon Stremio : le contrôle parental vaut aussi pour « à voir » et les listes', async () => {
  const kid = ssoClient('petit');
  await kid('PUT', '/marks/movie/496243', { watchlist: true });
  await kid('PUT', '/marks/movie/129', { watchlist: true });
  const id = (await admin('GET', '/admin/users?q=petit')).data.users[0].id;
  await admin('PATCH', `/admin/users/${id}`, { maxAge: 10 });
  const root = (await kid('POST', '/me/stremio')).data.url.replace(/manifest\.json$/, '');
  const wl = await (await fetch(root + 'catalog/movie/mf.watchlist.json')).json();
  assert.deepEqual(wl.metas.map((m) => m.id), ['tt0000129'], 'Parasite (16 ans) est retiré, Chihiro reste');
  assert.equal((await fetch(root + 'manifest.json', { method: 'POST' })).status, 405, 'lecture seule');
});

test('addon Stremio : « à voir » et avis donnés depuis la fiche Stremio', async () => {
  const s = ssoClient('cinephile');
  const url = (await s('POST', '/me/stremio')).data.url;
  const root = url.replace(/manifest\.json$/, '');
  assert.equal((await s('GET', '/me/stremio')).data.usedAt, null, 'Stremio ne s’est pas encore connecté');
  const man = await (await fetch(url)).json();
  assert.ok(man.resources.includes('stream'));
  // Recherche IA : activée par défaut, coupée compte par compte, y compris pour un addon déjà installé.
  assert.ok(man.catalogs.some((c) => c.id === 'mf.search'));
  assert.equal((await s('PATCH', '/me', { stremioSearch: false })).data.user.stremioSearch, false);
  assert.ok(!(await (await fetch(url)).json()).catalogs.some((c) => c.id === 'mf.search'));
  assert.deepEqual((await (await fetch(`${root}catalog/movie/mf.search/search=un%20thriller%20coréen.json`)).json()).metas, []);
  assert.equal((await s('PATCH', '/me', { stremioSearch: true })).data.user.stremioSearch, true);
  // Deux personnes sur le même Stremio : deux addons distincts.
  const other = ssoClient('colocataire');
  const theirs = await (await fetch((await other('POST', '/me/stremio')).data.url)).json();
  assert.notEqual(theirs.id, man.id);
  assert.notEqual(theirs.name, man.name);
  assert.ok((await s('GET', '/me/stremio')).data.usedAt, 'le passage de Stremio est noté');

  const streams = async (id = 'tt0496243') => (await (await fetch(`${root}stream/movie/${id}.json`)).json()).streams;
  assert.deepEqual((await (await fetch(`${root}stream/series/tt0496243.json`)).json()).streams, [], 'un film ne reçoit pas de liens pour une requête de série');
  let list = await streams();
  assert.equal(list.length, 2);
  assert.match(list[0].description, /Ajouter à ma liste « à voir »/);
  const page = await fetch(list[0].externalUrl);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  const html = await page.text();
  assert.match(html, /Parasite \(2019\)/);
  assert.match(html, /Ajouté à ta liste « à voir »/);
  assert.ok(!/<script/i.test(html), 'page sans script');
  assert.equal((await s('GET', '/title/movie/496243')).data.mark.watchlist, true);

  list = await streams();
  assert.match(list[0].description, /Dans ta liste « à voir »/);
  // « Je l'ai vu », puis l'avis : le titre quitte « à voir » et nourrit le profil.
  const seen = await (await fetch(list[1].externalUrl)).text();
  assert.match(seen, /Noté comme vu/);
  const rate = /action="([^"]*\/rate)"/.exec(seen)[1];
  assert.match(await (await fetch(rate + '?score=0')).text(), /Noté : 0\/10/);
  const mark = (await s('GET', '/title/movie/496243')).data.mark;
  assert.deepEqual([mark.seen, mark.rating, mark.watchlist], [true, 0, false]);
  assert.match((await streams())[1].description, /Vu · 0\/10/);

  // Épisode d'une série : l'identifiant porte saison et épisode.
  assert.equal((await (await fetch(`${root}stream/series/tt0001396:1:2.json`)).json()).streams.length, 2);
  assert.equal((await streams('tt9999999')).length, 0, 'titre inconnu : rien');
  assert.equal((await fetch(list[0].externalUrl.replace(/act\/m\d+/, 'act/x1'))).status, 404);
  assert.equal((await fetch(`${root}act/m496243/rate?v=5`)).status, 404, 'avis invalide');
});

test('recherche NDJSON : erreur dans le flux et annulation côté client', async () => {
  const err = await member('POST', '/search', { prompt: 'Plus récent', mode: 'refine', parent: 'inexistant' });
  assert.equal(err.status, 200);
  const errEv = err.data.find((e) => e.type === 'error');
  assert.equal(errEv?.status, 404);

  const before = (await member('GET', '/search')).data.searches.length;
  const ac = new AbortController();
  const res = await fetch(base + '/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-moviefinder': '1', cookie: member.cookie() },
    body: JSON.stringify({ prompt: 'Un film coréen annulé' }),
    signal: ac.signal,
  });
  const reader = res.body.getReader();
  await reader.read();
  ac.abort();
  await reader.cancel().catch(() => {});
  await new Promise((r) => setTimeout(r, 100));
  assert.equal((await member('GET', '/search')).data.searches.length, before, 'une recherche annulée ne doit pas être enregistrée');
});

test('listes et partages : isolation par utilisateur, partage de liste et révocation', async () => {
  const c = await member('POST', '/lists', { name: 'À partager', item: { media: 'movie', id: 129 } });
  assert.equal(c.status, 201);
  const listId = c.data.list.id;

  // Idempotence de l'ajout et validations.
  assert.equal((await member('PUT', `/lists/${listId}/items/movie/129`)).status, 200);
  assert.equal((await member('GET', `/lists/${listId}`)).data.items.length, 1);
  assert.equal((await member('PUT', `/lists/${listId}/items/bad/129`)).status, 400);
  assert.equal((await member('PATCH', `/lists/${listId}`, { name: '   ' })).status, 400);

  // Isolation : un autre compte ne peut ni modifier, ni supprimer, ni partager cette liste.
  assert.equal((await admin('PATCH', `/lists/${listId}`, { name: 'Piraté' })).status, 404);
  assert.equal((await admin('PUT', `/lists/${listId}/items/movie/27205`)).status, 404);
  assert.equal((await admin('DELETE', `/lists/${listId}/items/movie/129`)).status, 404);
  assert.equal((await admin('DELETE', `/lists/${listId}`)).status, 404);
  assert.equal((await admin('POST', '/shares', { kind: 'list', target: listId })).status, 404);

  // Partage de liste, consultation de la liste des partages, et protection contre la révocation par autrui.
  const sh = await member('POST', '/shares', { kind: 'list', target: listId });
  assert.equal(sh.status, 201);
  const mine = await member('GET', '/shares');
  assert.ok(mine.data.shares.some((s) => s.token === sh.data.token && s.kind === 'list'));
  const pub = await client()('GET', `/shared/${sh.data.token}`);
  assert.equal(pub.status, 200);
  assert.equal(pub.data.title, 'À partager');
  assert.equal(pub.data.items[0].id, 129);
  await admin('DELETE', `/shares/${sh.data.token}`);
  assert.equal((await client()('GET', `/shared/${sh.data.token}`)).status, 200, 'autrui ne peut pas révoquer');
  assert.equal((await member('POST', '/shares', { kind: 'invalid', target: listId })).status, 400);
  assert.equal((await member('POST', '/shares', { kind: 'title', target: 'm99999999' })).status, 404);
  assert.equal((await client()('GET', '/shared/jeton-inexistant')).status, 404);

  // Supprimer la liste supprime aussi son lien de partage.
  await member('DELETE', `/lists/${listId}`);
  assert.equal((await client()('GET', `/shared/${sh.data.token}`)).status, 404);
});

test('export authentifié, réimport sans écrasement, déconnexion et anti-CSRF', async () => {
  const u = ssoClient('exporteur');
  await u('PUT', '/marks/movie/129', { rating: 9 });
  await u('POST', '/lists', { name: 'Favoris', item: { media: 'movie', id: 129 } });
  await u('POST', '/lists', { name: 'Vide' });
  const exp = await u('GET', '/me/export');
  assert.equal(exp.status, 200);
  assert.ok(exp.data.marks.some((m) => m.tmdbId === 129));
  const fav = exp.data.lists.find((l) => l.name === 'Favoris');
  assert.ok(fav && fav.items.some((i) => i.tmdbId === 129 && i.media === 'movie' && i.title));
  assert.deepEqual(exp.data.lists.find((l) => l.name === 'Vide')?.items, []);
  const reimp = await u('POST', '/me/import', { files: [{ name: 'export.json', text: JSON.stringify(exp.data) }] });
  const doneEv = reimp.data.find((e) => e.type === 'done');
  assert.equal(doneEv.stats.kept, exp.data.marks.length);
  assert.equal(doneEv.stats.rated, 0);
  assert.equal(doneEv.stats.lists, 0);
  assert.equal(doneEv.stats.listItems, 0);

  // Anti-CSRF sur PUT, PATCH, DELETE et fermeture de session par POST /auth/logout.
  const c = client();
  await c('POST', '/auth/login', { email: 'admin@example.org', password: 'motdepasse-solide-42' });
  assert.equal((await c('PUT', '/marks/movie/129', { watchlist: true }, { header: false })).status, 403);
  assert.equal((await c('PATCH', '/me', { name: 'X' }, { header: false })).status, 403);
  assert.equal((await c('DELETE', '/lists/inexistant', undefined, { header: false })).status, 403);
  assert.equal((await c('POST', '/auth/logout')).status, 200);
  assert.equal((await c('GET', '/auth/me')).status, 401);
});

test('bibliothèque : compteurs des onglets à zéro puis agrégés en une requête', async () => {
  const u = ssoClient('biblio-compteurs');
  const empty = await u('GET', '/library');
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.data.counts, { watchlist: 0, seen: 0, loved: 0, liked: 0, disliked: 0 });

  await u('PUT', '/marks/movie/129', { watchlist: true });
  await u('PUT', '/marks/movie/496243', { seen: true, rating: 9 });
  await u('PUT', '/marks/movie/27205', { seen: true, rating: 7 });
  await u('PUT', '/marks/movie/680', { rating: 0 });
  await u('PUT', '/marks/movie/670', { hidden: true });

  const full = await u('GET', '/library');
  assert.equal(full.status, 200);
  assert.deepEqual(full.data.counts, { watchlist: 1, seen: 3, loved: 1, liked: 1, disliked: 2 });
});

test('listes et partages : état partagé, puces filtrées, pitch de fiche et compte suspendu', async () => {
  const u = ssoClient('partageur');
  const lst = (await u('POST', '/lists', { name: 'Soirée', item: { media: 'movie', id: 496243 } })).data.list;
  assert.equal(lst.shared, false);
  const shList = await u('POST', '/shares', { kind: 'list', target: lst.id });
  assert.equal(shList.status, 201);
  assert.equal((await u('GET', '/lists')).data.lists.find((x) => x.id === lst.id).shared, true);
  assert.equal((await u('GET', `/lists/${lst.id}`)).data.share, shList.data.token);
  assert.equal((await u('DELETE', `/lists/${lst.id}/items/bad/496243`)).status, 400);
  await u('DELETE', `/shares/${shList.data.token}`);
  assert.equal((await u('GET', '/lists')).data.lists.find((x) => x.id === lst.id).shared, false);
  assert.equal((await u('GET', `/lists/${lst.id}`)).data.share, null);

  // Partage de recherche : les puces de plateformes personnelles ne fuient pas.
  await u('PATCH', '/me', { providers: [8] });
  const s = done((await u('POST', '/search', { prompt: 'Un film coréen sur mes plateformes', media: 'movie' })).data).search;
  assert.ok(s.chips.some((c) => c.kind === 'provider'));
  const shSearch = await u('POST', '/shares', { kind: 'search', target: s.id });
  const pubSearch = await client()('GET', `/shared/${shSearch.data.token}`);
  assert.equal(pubSearch.status, 200);
  assert.ok(pubSearch.data.chips.every((c) => c.kind !== 'provider'));

  // Partage de fiche : reprend le dernier pitch de recherche et refuse une réf invalide.
  assert.equal((await u('POST', '/shares', { kind: 'title', target: 'x1' })).status, 404);
  const first = s.items[0];
  const shTitle = await u('POST', '/shares', { kind: 'title', target: first.ref });
  const pubTitle = await client()('GET', `/shared/${shTitle.data.token}`);
  assert.equal(pubTitle.status, 200);
  assert.equal(pubTitle.data.items[0].pitch, first.pitch);

  // Compte suspendu : ses liens de partage deviennent inaccessibles.
  const uid = (await admin('GET', '/admin/users?q=partageur')).data.users[0].id;
  await admin('PATCH', `/admin/users/${uid}`, { disabled: true });
  assert.equal((await client()('GET', `/shared/${shSearch.data.token}`)).status, 404);
  assert.equal((await client()('GET', `/shared/${shTitle.data.token}`)).status, 404);
});

test('sécurité API et import : anti-CSRF sur listes/partages/stremio/import et validations', async () => {
  const u = ssoClient('secu-api');
  await u('GET', '/auth/me');
  assert.equal((await u('POST', '/lists', { name: 'X' }, { header: false })).status, 403);
  assert.equal((await u('PUT', '/lists/abc/items/movie/129', undefined, { header: false })).status, 403);
  assert.equal((await u('POST', '/shares', { kind: 'list', target: 'abc' }, { header: false })).status, 403);
  assert.equal((await u('DELETE', '/shares/abc', undefined, { header: false })).status, 403);
  assert.equal((await u('POST', '/me/stremio', undefined, { header: false })).status, 403);
  assert.equal((await u('DELETE', '/me/stremio', undefined, { header: false })).status, 403);
  assert.equal((await u('POST', '/me/import', { files: [] }, { header: false })).status, 403);

  assert.equal((await u('POST', '/me/import', { files: [] })).status, 400);
  assert.equal((await u('POST', '/me/import', { files: 'pas-un-tableau' })).status, 400);
  const imp = await u('POST', '/me/import', {
    files: [
      { name: 'watched.csv', text: 'Date,Name,Year,Letterboxd URI\n2024-01-01,Parasite,2019,u1\n' },
      { name: 'watchlist.csv', text: 'Date,Name,Year,Letterboxd URI\n2024-01-02,Dune,2021,u2\n' },
    ],
  });
  const end = imp.data.find((e) => e.type === 'done');
  assert.equal(end.stats.seen, 1);
  assert.equal(end.stats.watchlist, 1);
});

test('pages publiques : redirections, JSON-LD, slash final et page introuvable', async () => {
  const origin = new URL(base).origin;

  for (const path of ['/index.html', '/INDEX.HTML']) {
    const res = await fetch(origin + path, { redirect: 'manual' });
    assert.equal(res.status, 301);
    assert.equal(res.headers.get('location'), '/');
  }

  for (const [from, to] of [['/a-propos/', '/a-propos'], ['/changelog/', '/changelog']]) {
    const res = await fetch(origin + from, { redirect: 'manual' });
    assert.equal(res.status, 301);
    assert.equal(res.headers.get('location'), to);
  }

  const homeHtml = await (await fetch(`${origin}/`)).text();
  assert.ok(homeHtml.includes('application/ld+json'));
  const aboutHtml = await (await fetch(`${origin}/a-propos`)).text();
  assert.ok(!aboutHtml.includes('application/ld+json'));

  const detailSlash = await fetch(`${origin}/t/movie/496243/`);
  assert.equal(detailSlash.status, 200);
  assert.equal(detailSlash.headers.get('x-robots-tag'), 'noindex');

  const missing = await fetch(`${origin}/page-inexistante`);
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get('x-robots-tag'), 'noindex');
  const missingHtml = await missing.text();
  assert.match(missingHtml, /Page introuvable/);
  assert.ok(!missingHtml.includes('js/app.js'));
});

test('routes complémentaires : calibrage, disponibilité, suppression des recherches et fournisseurs', async () => {
  const u = ssoClient('routes-extra');

  const providers = await u('GET', '/me/providers');
  assert.equal(providers.status, 200);
  assert.ok(providers.data.providers && typeof providers.data.providers === 'object');
  assert.ok(providers.data.providers.anthropic && providers.data.providers.openai && providers.data.providers.openai_compatible);

  const cal = await u('GET', '/calibrate?round=1');
  assert.equal(cal.status, 200);
  assert.ok(Array.isArray(cal.data.items));

  // Sans plateformes configurées, la disponibilité reste vide sans erreur.
  const availEmpty = await u('GET', '/library/availability?list=watchlist');
  assert.equal(availEmpty.status, 200);
  assert.deepEqual(availEmpty.data, { services: {} });

  await u('PATCH', '/me', { providers: [8] });
  await u('PUT', '/marks/movie/496243', { watchlist: true });
  const avail = await u('GET', '/library/availability?list=watchlist');
  assert.equal(avail.status, 200);
  assert.equal(typeof avail.data.services, 'object');
  assert.equal((await u('GET', '/library/availability?list=l:inexistant')).status, 404);

  // Suppression d'une recherche et purge de l'historique (avec ses partages).
  const s1 = done((await u('POST', '/search', { prompt: 'Un film coréen', media: 'movie' })).data).search;
  const s2 = done((await u('POST', '/search', { prompt: 'Un thriller coréen', media: 'movie' })).data).search;
  const sh1 = await u('POST', '/shares', { kind: 'search', target: s1.id });
  assert.equal(sh1.status, 201);

  assert.equal((await u('DELETE', `/search/${s1.id}`)).status, 200);
  assert.equal((await u('GET', `/search/${s1.id}`)).status, 404);
  assert.equal((await client()('GET', `/shared/${sh1.data.token}`)).status, 404);

  assert.equal((await u('DELETE', '/search')).status, 200);
  assert.equal((await u('GET', `/search/${s2.id}`)).status, 404);
  assert.deepEqual((await u('GET', '/search')).data.searches, []);
});
