import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.APP_SECRET ||= 'y'.repeat(40);
process.env.DATA_DIR ||= (await import('node:fs')).mkdtempSync((await import('node:path')).join((await import('node:os')).tmpdir(), 'mf-unit-'));

const { sanitizeIntent, heuristicIntent, intentChips } = await import('../src/reco/intent.js');
const { sanitizePicks, rejectReason } = await import('../src/reco/rank.js');
const { parseRef, card } = await import('../src/tmdb/normalize.js');
const { encrypt, decrypt } = await import('../src/lib/crypto.js');
const { parseJSON } = await import('../src/llm/index.js');
const { genreKeys } = await import('../src/tmdb/genres.js');

test("plan de recherche : toute valeur hors format est écartée", () => {
  const i = sanitizeIntent({ media: 'film', genres: ['romance', 'DROP TABLE'], countries: ['kr', 'Korea', 'FR'], yearFrom: 2030, yearTo: 1999, minRating: 42, keywords: 'pas une liste', candidates: [{ title: '' }, { title: 'Past Lives', year: '2023' }] });
  assert.equal(i.media, 'any');
  assert.deepEqual(i.genres, ['romance']);
  assert.deepEqual(i.countries, ['KR', 'FR']);
  assert.deepEqual([i.yearFrom, i.yearTo], [1999, 2030]);
  assert.equal(i.minRating, 9.5);
  assert.deepEqual(i.keywords, []);
  assert.deepEqual(i.candidates, [{ title: 'Past Lives', year: 2023, media: null }]);
});

test('analyse sans IA : genres, pays, époque, exclusions, « comme X »', () => {
  const a = heuristicIntent("Un polar danois des années 90, pas d'horreur");
  assert.deepEqual(a.genres, ['crime']);
  assert.deepEqual(a.excludeGenres, ['horror']);
  assert.deepEqual(a.countries, ['DK']);
  assert.deepEqual([a.yearFrom, a.yearTo], [1990, 1999]);
  const b = heuristicIntent('Une série drôle comme The Office');
  assert.equal(b.media, 'tv');
  assert.equal(b.similarTo[0].title, 'The Office');
  const c = heuristicIntent('un k-drama romantique récent');
  assert.equal(c.media, 'tv');
  assert.deepEqual(c.countries, ['KR']);
  assert.ok(c.yearFrom >= new Date().getFullYear() - 5);
  assert.ok(intentChips(c).some((x) => x.label === 'Corée du Sud'));
});

test("sélection de l'IA : refs inconnues, doublons et tirets cadratins nettoyés", () => {
  const byRef = new Map([['m1', {}], ['t2', {}]]);
  const out = sanitizePicks({ picks: [{ ref: 'm1', score: 140, pitch: 'Beau — et juste.' }, { ref: 'm1' }, { ref: 'm3' }, { ref: 't2', score: -4 }] }, byRef);
  assert.deepEqual(out.picks.map((p) => p.ref), ['m1', 't2']);
  assert.equal(out.picks[0].score, 100);
  assert.equal(out.picks[1].score, 0);
  assert.equal(out.picks[0].pitch, 'Beau, et juste.');
});

test('contraintes dures', () => {
  const intent = sanitizeIntent({ media: 'movie', countries: ['KR'], yearFrom: 2015, excludeGenres: ['horror'] });
  const profile = { seen: new Set(['m9']), disliked: new Set(['m8']) };
  const base = { ref: 'm1', media: 'movie', year: 2019, date: '2019-05-01', countries: ['KR'], genres: ['drama'], poster: '/p.jpg', overview: 'x', votes: 100, vote: 7 };
  assert.equal(rejectReason(base, intent, profile), null);
  assert.equal(rejectReason({ ...base, media: 'tv' }, intent, profile), 'media');
  assert.equal(rejectReason({ ...base, countries: ['US'] }, intent, profile), 'country');
  assert.equal(rejectReason({ ...base, year: 2010 }, intent, profile), 'year');
  assert.equal(rejectReason({ ...base, genres: ['horror'] }, intent, profile), 'genre');
  assert.equal(rejectReason({ ...base, ref: 'm9' }, intent, profile), 'seen');
  assert.equal(rejectReason({ ...base, ref: 'm8' }, intent, profile), 'disliked');
  assert.equal(rejectReason({ ...base, date: '2999-01-01' }, intent, profile), 'unreleased');
});

test('références et cartes TMDB', () => {
  assert.deepEqual(parseRef('t1396'), { media: 'tv', id: 1396 });
  assert.equal(parseRef('x1'), null);
  assert.equal(parseRef('m1; DROP'), null);
  const c = card({ id: 1, name: 'Dark', first_air_date: '2017-12-01', genre_ids: [10765, 9648], origin_country: ['DE'] });
  assert.equal(c.media, 'tv');
  assert.equal(c.year, 2017);
  assert.deepEqual(c.genres.sort(), ['fantasy', 'mystery', 'scifi']);
  assert.deepEqual(genreKeys('movie', [10749, 18]), ['romance', 'drama']);
});

test('chiffrement lié au contexte', () => {
  const enc = encrypt('sk-abc', 'ai_engine:1');
  assert.equal(decrypt(enc, 'ai_engine:1'), 'sk-abc');
  assert.throws(() => decrypt(enc, 'ai_engine:2'));
  assert.notEqual(encrypt('sk-abc', 'a'), encrypt('sk-abc', 'a'));
});

test('lecture du JSON renvoyé par les modèles', () => {
  assert.deepEqual(parseJSON('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJSON('Voici : {"a": {"b": "}"}} merci'), { a: { b: '}' } });
  assert.throws(() => parseJSON('pas de json'));
});

test("Claude 5 : effort au plus bas, marge pour la réflexion, réponse vide expliquée", async () => {
  const { complete } = await import('../src/llm/providers/anthropic.js');
  const realFetch = globalThis.fetch;
  let sent;
  const reply = (data) => (globalThis.fetch = async (_url, opts) => {
    sent = JSON.parse(opts.body);
    return new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  try {
    reply({ content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: '{"ok":true}' }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 } });
    const out = await complete({ apiKey: 'k', model: 'claude-haiku-5-5' }, { system: 's', prompt: 'p', maxTokens: 200 });
    assert.equal(out.text, '{"ok":true}');
    assert.deepEqual(sent.output_config, { effort: 'low' });
    assert.ok(sent.max_tokens > 200);
    assert.equal(sent.thinking, undefined);
    assert.equal(sent.temperature, undefined);

    await complete({ apiKey: 'k', model: 'claude-haiku-4-5' }, { system: 's', prompt: 'p', maxTokens: 200 });
    assert.equal(sent.output_config, undefined, "Haiku 4.5 refuse le réglage d'effort");
    assert.equal(sent.max_tokens, 200);

    reply({ content: [{ type: 'thinking', thinking: '' }], stop_reason: 'max_tokens', usage: {} });
    await assert.rejects(complete({ apiKey: 'k', model: 'claude-sonnet-5-5' }, { system: 's', prompt: 'p', maxTokens: 200 }), /limite de longueur/);
  } finally {
    globalThis.fetch = realFetch;
  }
});
