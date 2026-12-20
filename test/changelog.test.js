import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addEntry, release } from '../scripts/changelog.mjs';

const json = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));

test('changelog : fichier bien formé, version courante présente', () => {
  const releases = json('../public/changelog.json');
  for (const [i, r] of releases.entries()) {
    assert.ok(r.version === null ? i === 0 : /^\d+\.\d+\.\d+$/.test(r.version));
    assert.match(r.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(r.changes.length && r.changes.every((c) => typeof c === 'string' && c.trim()));
  }
  // Le journal ne doit jamais être en retard sur une version qu'il annonce ; un numéro absent ne bloque rien
  // (`node scripts/changelog.mjs --release X.Y.Z` le complète).
  const newest = releases.find((r) => r.version)?.version;
  const cmp = (a, b) => a.split('.').map(Number).reduce((d, n, i) => d || n - Number(b.split('.')[i]), 0);
  assert.ok(!newest || cmp(newest, json('../package.json').version) <= 0, 'le journal annonce une version plus récente que package.json');
});

test('changelog : ajout d’un résumé puis publication', () => {
  const base = [{ version: '1.0.0', date: '2026-01-01', changes: ['a'] }];
  const one = addEntry(base, '  b  ', '2026-01-02');
  assert.deepEqual(one[0], { version: null, date: '2026-01-02', changes: ['b'] });
  const two = addEntry(addEntry(one, 'c', '2026-01-03'), 'c', '2026-01-03');
  assert.deepEqual(two[0].changes, ['c', 'b']);
  assert.equal(release(two, '1.1.0', '2026-01-04')[0].version, '1.1.0');
  assert.throws(() => addEntry(base, ' '));
  // Publication sans nouveauté en attente : une entrée discrète est créée, et republier ne duplique rien.
  const quiet = release(base, '1.1.0', '2026-01-04');
  assert.equal(quiet[0].version, '1.1.0');
  assert.equal(quiet[0].changes.length, 1);
  assert.equal(release(quiet, '1.1.0'), quiet);
});
