import * as openai from './providers/openai.js';
import * as anthropic from './providers/anthropic.js';
import * as gemini from './providers/gemini.js';
import { LLMError, redactSecret } from './errors.js';

export { LLMError };

/**
 * Fournisseurs proposés. Ceux qui parlent le protocole d'OpenAI passent par le même client,
 * avec leur adresse préréglée. Le premier modèle de chaque liste est proposé par défaut.
 */
export const PROVIDERS = {
  anthropic: { label: 'Anthropic (Claude)', models: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'], keyUrl: 'https://console.anthropic.com/settings/keys' },
  openai: { label: 'OpenAI', models: ['gpt-5-mini', 'gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol'], keyUrl: 'https://platform.openai.com/api-keys' },
  gemini: { label: 'Google Gemini', models: ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.1-pro-preview'], keyUrl: 'https://aistudio.google.com/apikey' },
  mistral: { label: 'Mistral AI', models: ['mistral-medium-latest', 'mistral-small-latest', 'mistral-large-latest'], baseUrl: 'https://api.mistral.ai/v1', keyUrl: 'https://console.mistral.ai/api-keys' },
  openrouter: { label: 'OpenRouter', models: ['anthropic/claude-sonnet-5.5', 'openai/gpt-5-mini', 'google/gemini-3.6-flash'], baseUrl: 'https://openrouter.ai/api/v1', keyUrl: 'https://openrouter.ai/keys' },
  groq: { label: 'Groq', models: ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b'], baseUrl: 'https://api.groq.com/openai/v1', keyUrl: 'https://console.groq.com/keys' },
  deepseek: { label: 'DeepSeek', models: ['deepseek-chat'], baseUrl: 'https://api.deepseek.com/v1', keyUrl: 'https://platform.deepseek.com/api_keys' },
  xai: { label: 'Grok (xAI)', models: ['grok-4.3', 'grok-4.7'], baseUrl: 'https://api.grok.com/v1', keyUrl: 'https://console.x.ai' },
  openai_compatible: { label: 'Autre serveur compatible OpenAI (Infomaniak, Ollama, LM Studio…)', short: 'Serveur compatible OpenAI', models: [], custom: true },
};

const clientFor = (provider) => (provider === 'anthropic' ? anthropic : provider === 'gemini' ? gemini : PROVIDERS[provider] ? openai : null);

/** Nom court d'un fournisseur, pour les étiquettes. */
export const providerName = (p) => PROVIDERS[p]?.short || PROVIDERS[p]?.label || p;

/** Adresse effective d'un moteur : préréglée pour les fournisseurs connus, choisie pour un serveur libre. */
export const baseUrlFor = (provider, custom) => (provider === 'openai_compatible' ? custom : PROVIDERS[provider]?.baseUrl || null);

/** Appelle un moteur et renvoie { data, usage } où data est l'objet JSON produit. */
export async function completeJSON(ai, { system, prompt, maxTokens = 1500, temperature = 0.5 }) {
  const client = clientFor(ai.provider);
  if (!client) throw new LLMError(`Fournisseur inconnu : ${ai.provider}`, { fatal: true });
  const call = { ...ai, baseUrl: baseUrlFor(ai.provider, ai.baseUrl) };
  let out;
  try {
    out = await client.complete(call, { system, prompt, maxTokens, temperature });
  } catch (err) {
    if (err instanceof LLMError) throw err;
    const reason = err.name === 'TimeoutError' || err.cause?.name === 'TimeoutError' ? 'délai dépassé' : redactSecret(err.message, ai.apiKey);
    throw new LLMError(`Impossible de joindre ${PROVIDERS[ai.provider]?.label || ai.provider} : ${reason}`, { provider: ai.provider });
  }
  try {
    return { data: parseJSON(out.text), usage: out.usage };
  } catch (err) {
    err.usage = out.usage; // la réponse illisible a quand même été facturée
    throw err;
  }
}

function tryParseObject(raw) {
  try {
    const val = JSON.parse(raw);
    return val && typeof val === 'object' && !Array.isArray(val) ? val : null;
  } catch {
    return null;
  }
}

function extractBalancedJSON(text) {
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '{') continue;
    let depth = 0;
    let inString = false;
    let escape = false;
    for (let j = i; j < text.length; j++) {
      const ch = text[j];
      if (escape) {
        escape = false;
        continue;
      }
      if (inString) {
        if (ch === '\\') escape = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '{' || ch === '[') depth++;
      else if (ch === '}' || ch === ']') {
        depth--;
        if (depth === 0) {
          const parsed = tryParseObject(text.slice(i, j + 1));
          if (parsed) return parsed;
          break;
        }
      }
    }
  }
  return null;
}

export function parseJSON(text) {
  const t = String(text || '').trim();
  const direct = tryParseObject(t.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, ''));
  if (direct) return direct;
  for (const m of t.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) {
    const fenced = tryParseObject(m[1].trim());
    if (fenced) return fenced;
  }
  const balanced = extractBalancedJSON(t);
  if (balanced) return balanced;
  throw new LLMError('Le modèle a renvoyé une réponse illisible (JSON attendu).', { badOutput: true });
}
