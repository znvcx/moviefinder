// Tests unitaires et d'intégration du panneau de configuration dynamique.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateSettingValue, SCHEMA_MAP, REDACTED_MARKER } from '../src/services/config-schema.js';
import { getSetting, invalidateConfigCache } from '../src/services/settings.js';
import { q } from '../src/db/index.js';

// ---------------------------------------------------------------- tests unitaires du schéma

test('validation du schéma : types, plages, couleurs, URLs et listes', () => {
  assert.deepEqual(validateSettingValue(SCHEMA_MAP.get('theme.accentColor'), '#F6C36A'), { ok: true, value: '#f6c36a' });
  assert.equal(validateSettingValue(SCHEMA_MAP.get('theme.accentColor'), 'red').ok, false);
  assert.equal(validateSettingValue(SCHEMA_MAP.get('theme.accentColor'), '#12345').ok, false);

  assert.deepEqual(validateSettingValue(SCHEMA_MAP.get('theme.ambientOpacity'), 0.2), { ok: true, value: 0.2 });
  assert.equal(validateSettingValue(SCHEMA_MAP.get('theme.ambientOpacity'), 1.5).ok, false);
  assert.equal(validateSettingValue(SCHEMA_MAP.get('theme.ambientOpacity'), -0.1).ok, false);

  assert.equal(validateSettingValue(SCHEMA_MAP.get('instanceName'), '   ').ok, false);
  assert.deepEqual(validateSettingValue(SCHEMA_MAP.get('instanceName'), '  MonCiné  '), { ok: true, value: 'MonCiné' });

  assert.equal(validateSettingValue(SCHEMA_MAP.get('integrations.supportUrl'), 'javascript:alert(1)').ok, false);
  assert.equal(validateSettingValue(SCHEMA_MAP.get('integrations.supportUrl'), 'https://example.org/aide').ok, true);
  assert.deepEqual(validateSettingValue(SCHEMA_MAP.get('integrations.supportUrl'), ''), { ok: true, value: '' });

  assert.deepEqual(
    validateSettingValue(SCHEMA_MAP.get('content.moodSuggestions'), ['Chill', 'chill', '  Thriller  ', '']),
    { ok: true, value: ['Chill', 'Thriller'] }
  );

  assert.deepEqual(validateSettingValue(SCHEMA_MAP.get('integrations.webhookSecret'), REDACTED_MARKER), { ok: true, skip: true });
  assert.equal(validateSettingValue(SCHEMA_MAP.get('userKeys'), 'true').ok, false);
  assert.deepEqual(validateSettingValue(SCHEMA_MAP.get('userKeys'), false), { ok: true, value: false });
  assert.equal(validateSettingValue(SCHEMA_MAP.get('registrationMode'), 'autre').ok, false);
  assert.equal(validateSettingValue(SCHEMA_MAP.get('registrationMode'), 'own_keys').ok, true);
});

test('fallback sur la valeur par défaut si la base contient une donnée corrompue', () => {
  q.run("INSERT INTO settings (key, value) VALUES ('theme.accentColor', '\"not-a-color\"') ON CONFLICT (key) DO UPDATE SET value = excluded.value");
  q.run("INSERT INTO settings (key, value) VALUES ('theme.posterWidth', '99999') ON CONFLICT (key) DO UPDATE SET value = excluded.value");
  invalidateConfigCache();
  assert.equal(getSetting('theme.accentColor'), '#f6c36a');
  assert.equal(getSetting('theme.posterWidth'), 148);
  q.run("DELETE FROM settings WHERE key IN ('theme.accentColor', 'theme.posterWidth')");
  invalidateConfigCache();
});

// ---------------------------------------------------------------- tests API de bout en bout

const root = path.resolve(import.meta.dirname, '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moviefinder-cfg-test-'));
const port = await new Promise((resolve) => {
  const probe = net.createServer().listen(0, '127.0.0.1', () => {
    const p = probe.address().port;
    probe.close(() => resolve(p));
  });
});
const base = `http://127.0.0.1:${port}/api`;
let server;

function client() {
  let cookie = '';
  return async (method, p, body) => {
    const res = await fetch(base + p, {
      method,
      headers: { 'content-type': 'application/json', 'x-moviefinder': '1', cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, text };
  };
}

before(async () => {
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], {
    cwd: root,
    env: { ...process.env, DATA_DIR: dataDir, PORT: String(port), HOST: '127.0.0.1', ALLOW_REGISTRATION: 'true' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), 10_000);
    server.stdout.on('data', (d) => {
      if (String(d).includes('tourne sur')) {
        clearTimeout(timer);
        resolve();
      }
    });
    server.on('exit', (c) => reject(new Error(`exit ${c}`)));
  });
});

after(async () => {
  if (server && server.exitCode === null) {
    await new Promise((resolve) => {
      const t = setTimeout(resolve, 2000);
      server.once('exit', () => {
        clearTimeout(t);
        resolve();
      });
      server.kill('SIGTERM');
    });
  }
  try {
    fs.rmSync(dataDir, { recursive: true, force: true });
  } catch {}
});

test('API config : accès réservé aux admins, validation, secrets masqués, audit, rollback, import/export', async () => {
  const anon = client();
  const admin = client();
  const member = client();

  // Anonyme refusé
  assert.equal((await anon('GET', '/admin/config')).status, 401);
  assert.equal((await anon('PATCH', '/admin/config', { values: { instanceName: 'Hack' } })).status, 401);
  assert.equal((await anon('GET', '/admin/config/export')).status, 401);

  // Premier compte = admin, second = membre
  assert.equal((await admin('POST', '/auth/register', { email: 'admin@test.fr', name: 'Admin', password: 'correct-horse-battery-staple' })).status, 201);
  assert.equal((await member('POST', '/auth/register', { email: 'user@test.fr', name: 'Membre', password: 'another-strong-password-42' })).status, 201);

  // Membre simple refusé (403)
  assert.equal((await member('GET', '/admin/config')).status, 403);
  assert.equal((await member('PATCH', '/admin/config', { values: { instanceName: 'Nope' } })).status, 403);
  assert.equal((await member('POST', '/admin/config/reset', { domain: 'all' })).status, 403);
  assert.equal((await member('GET', '/admin/config/export')).status, 403);

  // Lecture admin : schéma + valeurs
  const get1 = await admin('GET', '/admin/config');
  assert.equal(get1.status, 200);
  assert.ok(get1.json.schema.domains.length >= 6);
  assert.equal(get1.json.values['integrations.webhookSecret'].configured, false);
  const v1 = get1.json.version;

  // Validation invalide refusée
  const bad = await admin('PATCH', '/admin/config', { values: { 'theme.accentColor': 'not-hex', 'theme.ambientOpacity': 99 } });
  assert.equal(bad.status, 400);

  // Mise à jour valide + secret chiffré
  const secretVal = 'super-secret-webhook-token-123456';
  const upd = await admin('PATCH', '/admin/config', {
    values: {
      instanceName: 'CinéClub',
      'theme.accentColor': '#38bdf8',
      'integrations.webhookSecret': secretVal,
      'performance.tmdbCacheTtl': 43200,
    },
  });
  assert.equal(upd.status, 200);
  assert.equal(upd.json.updated, 4);
  assert.ok(upd.json.version > v1);

  // Jamais de secret en clair dans GET, /about, audit ou export
  assert.equal(upd.text.includes(secretVal), false);
  const about = await anon('GET', '/about');
  assert.equal(about.status, 200);
  assert.equal(about.json.config.instanceName, 'CinéClub');
  assert.equal(about.json.config['theme.accentColor'], '#38bdf8');
  assert.equal(about.json.config['performance.tmdbCacheTtl'], undefined);
  assert.equal(about.json.config['integrations.webhookSecret'], undefined);
  assert.equal(about.text.includes(secretVal), false);

  const exp = await admin('GET', '/admin/config/export');
  assert.equal(exp.status, 200);
  assert.equal(exp.text.includes(secretVal), false);
  assert.equal(exp.json.values['integrations.webhookSecret'], REDACTED_MARKER);
  assert.equal(exp.json.values.instanceName, 'CinéClub');

  // Import dry-run + import réel (ignore __REDACTED__ et clés inconnues)
  const dry = await admin('POST', '/admin/config/import', {
    dryRun: true,
    payload: { values: { instanceName: 'CinéSalon', unknownKey: 123, 'integrations.webhookSecret': REDACTED_MARKER } },
  });
  assert.equal(dry.status, 200);
  assert.equal(dry.json.ok, true);
  assert.equal(dry.json.changes.length, 1);
  assert.equal(dry.json.ignored.length, 2);

  const imp = await admin('POST', '/admin/config/import', {
    dryRun: false,
    payload: { values: { instanceName: 'CinéSalon', unknownKey: 123, 'integrations.webhookSecret': REDACTED_MARKER } },
  });
  assert.equal(imp.status, 200);
  assert.equal(imp.json.values.instanceName, 'CinéSalon');
  assert.equal(imp.json.values['integrations.webhookSecret'].configured, true);

  // Rollback via audit
  const auditId = imp.json.audit[0].id;
  const rb = await admin('POST', `/admin/config/rollback/${auditId}`);
  assert.equal(rb.status, 200);
  assert.equal(rb.json.values.instanceName, 'CinéClub');

  // Reset section apparence (ne supprime pas le secret)
  const rst = await admin('POST', '/admin/config/reset', { domain: 'appearance' });
  assert.equal(rst.status, 200);
  assert.equal(rst.json.values['theme.accentColor'], '#f6c36a');
  assert.equal(rst.json.values['integrations.webhookSecret'].configured, true);
});
