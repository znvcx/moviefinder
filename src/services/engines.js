// Moteurs IA : ceux de l'instance (administration) et, si l'instance l'autorise, ceux de chaque personne.
import { q, tx, now, uuid } from '../db/index.js';
import { encrypt, tryDecrypt, engineKeyContext, keyHint } from '../lib/crypto.js';
import { HttpError, cleanText } from '../lib/util.js';
import { assertPublicUrl } from '../lib/net.js';
import { PROVIDERS, completeJSON, LLMError, providerName } from '../llm/index.js';
import { listModels } from '../llm/models.js';
import { priceFor, costOf, refreshPrices } from '../llm/pricing.js';
import { getSetting } from './settings.js';

const ownerClause = (userId) => (userId == null ? ['user_id IS NULL', []] : ['user_id = ?', [userId]]);

export function listEngines(userId) {
  const [w, p] = ownerClause(userId);
  const rows = q.all(`SELECT * FROM ai_engines WHERE ${w} ORDER BY is_default DESC, id`, ...p);
  // En arrière-plan : un moteur utilisé garde un tarif à jour, une instance sans IA n'appelle personne.
  if (rows.length) refreshPrices();
  return rows;
}

export function publicEngine(row) {
  return {
    id: row.uuid,
    provider: row.provider,
    providerLabel: providerName(row.provider),
    model: row.model,
    label: row.label || `${providerName(row.provider)} · ${row.model}`,
    customLabel: row.label || null,
    keyHint: row.key_hint,
    baseUrl: row.provider === 'openai_compatible' ? row.base_url : null,
    isDefault: !!row.is_default,
    status: row.status,
    lastError: row.last_error,
    lastErrorAt: row.last_error_at,
    price: priceFor(row),
  };
}

function toAI(row) {
  return { id: row.id, uuid: row.uuid, provider: row.provider, model: row.model, baseUrl: row.base_url, apiKey: tryDecrypt(row.api_key_enc, engineKeyContext(row.uuid)), row };
}

function findOwned(userId, engineUuid) {
  const [w, p] = ownerClause(userId);
  const row = q.one(`SELECT * FROM ai_engines WHERE uuid = ? AND ${w}`, String(engineUuid), ...p);
  if (!row) throw new HttpError(404, 'Moteur introuvable.');
  return row;
}

/**
 * Modèles disponibles pour une clé en cours de saisie, ou pour celle d'un moteur déjà enregistré.
 * La clé enregistrée ne part que vers l'adresse pour laquelle elle a été donnée.
 */
export async function availableModels(userId, body) {
  const provider = String(body.provider ?? '');
  if (!PROVIDERS[provider]) throw new HttpError(400, 'Choisis un fournisseur dans la liste.');
  const custom = provider === 'openai_compatible';
  const baseUrl = custom ? cleanText(body.baseUrl, 300) : null;
  if (custom && !baseUrl) throw new HttpError(400, "Indique d'abord l'adresse du serveur.");
  let apiKey = cleanText(body.apiKey, 400);
  if (!apiKey && body.engine) {
    const row = findOwned(userId, body.engine);
    if (row.provider === provider && (!custom || row.base_url === baseUrl)) apiKey = tryDecrypt(row.api_key_enc, engineKeyContext(row.uuid)) || '';
  }
  if (!apiKey && !custom && provider !== 'openrouter') throw new HttpError(400, "Colle d'abord la clé API du fournisseur.");
  try {
    return await listModels({ provider, apiKey, baseUrl });
  } catch (err) {
    throw err instanceof LLMError ? new HttpError(400, err.message) : err;
  }
}

async function validate(body, existing) {
  const provider = String(body.provider ?? existing?.provider ?? '');
  if (!PROVIDERS[provider]) throw new HttpError(400, 'Choisis un fournisseur dans la liste.');
  const model = cleanText(body.model ?? existing?.model ?? PROVIDERS[provider].models[0] ?? '', 120);
  if (!model) throw new HttpError(400, 'Indique le nom du modèle.');
  let baseUrl = null;
  if (provider === 'openai_compatible') {
    baseUrl = cleanText(body.baseUrl ?? existing?.base_url ?? '', 300);
    if (!baseUrl) throw new HttpError(400, "Indique l'adresse du serveur (ex. https://mon-serveur/v1).");
    await assertPublicUrl(baseUrl);
  }
  const apiKey = body.apiKey === undefined ? undefined : cleanText(body.apiKey, 400);
  if (!existing && !apiKey && provider !== 'openai_compatible') throw new HttpError(400, 'Colle la clé API du fournisseur.');
  const price = (v) => (v === '' || v == null ? null : Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null);
  return {
    provider,
    model,
    baseUrl,
    apiKey,
    label: body.label === undefined ? existing?.label ?? null : cleanText(body.label, 60) || null,
    priceIn: body.priceIn === undefined ? existing?.price_in ?? null : price(body.priceIn),
    priceOut: body.priceOut === undefined ? existing?.price_out ?? null : price(body.priceOut),
  };
}

export async function addEngine(userId, body) {
  if (listEngines(userId).length >= 12) throw new HttpError(400, 'Douze moteurs au maximum.');
  const v = await validate(body);
  const id = uuid();
  const first = listEngines(userId).length === 0;
  q.run(
    `INSERT INTO ai_engines (uuid, user_id, provider, model, label, api_key_enc, key_hint, base_url, is_default, price_in, price_out)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    userId,
    v.provider,
    v.model,
    v.label,
    v.apiKey ? encrypt(v.apiKey, engineKeyContext(id)) : null,
    v.apiKey ? keyHint(v.apiKey) : null,
    v.baseUrl,
    first || body.isDefault ? 1 : 0,
    v.priceIn,
    v.priceOut
  );
  if (body.isDefault && !first) setDefault(userId, id);
  return publicEngine(q.one('SELECT * FROM ai_engines WHERE uuid = ?', id));
}

export async function updateEngine(userId, engineUuid, body) {
  const row = findOwned(userId, engineUuid);
  const v = await validate(body, row);
  const keyChanged = v.apiKey !== undefined && v.apiKey !== '';
  q.run(
    `UPDATE ai_engines SET provider = ?, model = ?, label = ?, base_url = ?, price_in = ?, price_out = ?,
       api_key_enc = COALESCE(?, api_key_enc), key_hint = COALESCE(?, key_hint), status = 'ok', last_error = NULL WHERE id = ?`,
    v.provider,
    v.model,
    v.label,
    v.baseUrl,
    v.priceIn,
    v.priceOut,
    keyChanged ? encrypt(v.apiKey, engineKeyContext(row.uuid)) : null,
    keyChanged ? keyHint(v.apiKey) : null,
    row.id
  );
  if (body.isDefault) setDefault(userId, row.uuid);
  return publicEngine(q.one('SELECT * FROM ai_engines WHERE id = ?', row.id));
}

export function setDefault(userId, engineUuid) {
  const row = findOwned(userId, engineUuid);
  const [w, p] = ownerClause(userId);
  tx(() => {
    q.run(`UPDATE ai_engines SET is_default = 0 WHERE ${w}`, ...p);
    q.run('UPDATE ai_engines SET is_default = 1 WHERE id = ?', row.id);
  });
}

export function removeEngine(userId, engineUuid) {
  const row = findOwned(userId, engineUuid);
  q.run('DELETE FROM ai_engines WHERE id = ?', row.id);
  if (row.is_default) {
    const [w, p] = ownerClause(userId);
    q.run(`UPDATE ai_engines SET is_default = 1 WHERE id = (SELECT id FROM ai_engines WHERE ${w} ORDER BY id LIMIT 1)`, ...p);
  }
}

/** Essai réel d'un moteur : une petite question, réponse JSON attendue. */
export async function testEngine(userId, engineUuid) {
  const row = findOwned(userId, engineUuid);
  const ai = toAI(row);
  if (!ai.apiKey && row.provider !== 'openai_compatible') throw new HttpError(400, 'La clé de ce moteur est illisible : saisis-la à nouveau.');
  const started = Date.now();
  try {
    const { data, usage } = await completeJSON(ai, {
      system: 'Tu réponds uniquement en JSON.',
      prompt: 'Donne le titre original et l\'année du film de Bong Joon-ho qui a reçu la Palme d\'or. Réponds {"title": "...", "year": 0000}.',
      maxTokens: 200,
    });
    recordUsage({ userId: null, engine: row, kind: 'test', usage, instance: row.user_id == null });
    markOk(row.id);
    return { ok: true, ms: Date.now() - started, answer: `${data.title ?? '?'} (${data.year ?? '?'})` };
  } catch (err) {
    if (err.usage) recordUsage({ userId: null, engine: row, kind: 'test', usage: err.usage, instance: row.user_id == null });
    markError(row.id, err);
    throw new HttpError(400, err.message);
  }
}

export function markError(engineId, err) {
  q.run("UPDATE ai_engines SET status = 'error', last_error = ?, last_error_at = ? WHERE id = ?", String(err.message).slice(0, 300), now(), engineId);
}
export const markOk = (engineId) => q.run("UPDATE ai_engines SET status = 'ok', last_error = NULL, last_error_at = NULL WHERE id = ? AND status <> 'ok'", engineId);

export function recordUsage({ userId, engine, kind, usage, instance }) {
  if (!usage) return;
  const cost = costOf(priceFor(engine), usage.input || 0, usage.output || 0);
  q.run('INSERT INTO usage (user_id, engine_id, instance_ai, kind, input, output, cost) VALUES (?, ?, ?, ?, ?, ?, ?)', userId, engine.id, instance ? 1 : 0, kind, usage.input || 0, usage.output || 0, cost);
}

// ---------------------------------------------------------------- choix du moteur pour une recherche

/** Recherches IA faites aujourd'hui (UTC) par une personne sur les moteurs de l'instance. */
export const usedToday = (userId) =>
  q.one("SELECT COUNT(*) AS n FROM searches WHERE user_id = ? AND instance_ai = 1 AND created_at >= date('now')", userId).n +
  // Les avis « ça va me plaire ? » et les programmes passent aussi par l'IA.
  q.one("SELECT COUNT(*) AS n FROM usage WHERE user_id = ? AND instance_ai = 1 AND kind IN ('verdict', 'program') AND created_at >= date('now')", userId).n;

export const instanceSpendThisMonth = () => q.one("SELECT COALESCE(SUM(cost), 0) AS c FROM usage WHERE instance_ai = 1 AND created_at >= date('now', 'start of month')").c;

/** Droit aux moteurs de l'instance : réglé par compte dans l'administration, toujours acquis aux administrateurs. */
export const hasInstanceAccess = (user) => user.role === 'admin' || !!user.instance_keys;

/** Clés personnelles : si l'instance les autorise, et toujours pour qui n'a pas accès aux siennes. */
export const canUseOwnKeys = (user) => (!!getSetting('userKeys') || !hasInstanceAccess(user));

/**
 * Moteurs à essayer, dans l'ordre, pour une personne : les siens d'abord (si l'instance le permet),
 * puis ceux de l'instance si son compte y a droit, tant que son quota du jour et le budget du mois le permettent.
 * Renvoie { chain, instance, reason } ; chain vide = mode sans IA (reason dit pourquoi).
 */
export function enginesFor(user) {
  const ready = (rows) => rows.map(toAI).filter((a) => a.apiKey || a.provider === 'openai_compatible');
  const sortOk = (rows) => [...rows].sort((a, b) => (a.status === 'ok' ? 0 : 1) - (b.status === 'ok' ? 0 : 1));
  if (canUseOwnKeys(user)) {
    const own = ready(sortOk(listEngines(user.id)));
    if (own.length) return { chain: own, instance: false, reason: null };
  }
  if (!hasInstanceAccess(user)) return { chain: [], instance: false, reason: 'own_key' };
  const shared = ready(sortOk(listEngines(null)));
  if (!shared.length) return { chain: [], instance: true, reason: 'none' };
  if (user.role !== 'admin') {
    const quota = getSetting('dailyQuota');
    if (quota > 0 && usedToday(user.id) >= quota) return { chain: [], instance: true, reason: 'quota' };
    const budget = getSetting('monthlyBudget');
    if (budget > 0 && instanceSpendThisMonth() >= budget) return { chain: [], instance: true, reason: 'budget' };
  }
  return { chain: shared, instance: true, reason: null };
}

/** Appelle le premier moteur qui répond ; les suivants servent de relais si un fournisseur est en panne. */
export async function callChain(chain, { userId, instance, kind }, request) {
  let lastErr;
  for (const ai of chain) {
    try {
      const { data, usage } = await completeJSON(ai, request);
      recordUsage({ userId, engine: ai.row, kind, usage, instance });
      markOk(ai.id);
      return { data, engine: ai };
    } catch (err) {
      if (err.usage) recordUsage({ userId, engine: ai.row, kind, usage: err.usage, instance });
      lastErr = err;
      if (err instanceof LLMError && (err.fatal || err.status === 429)) markError(ai.id, err);
    }
  }
  throw lastErr || new LLMError('Aucun moteur IA disponible.');
}
