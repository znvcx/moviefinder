import { httpError, LLMError } from '../errors.js';

// Les modèles Claude 5 (et Fable, Mythos) réfléchissent par défaut avant de répondre, et cette réflexion
// consomme le plafond max_tokens : sans marge, elle peut l'épuiser et la réponse arrive vide.
const thinksByDefault = (model) => /^claude-(fable|mythos)|^claude-(opus|sonnet|haiku)-5/.test(model);
// Modèles qui acceptent le réglage d'effort (output_config.effort).
const takesEffort = (model) => thinksByDefault(model) || /^claude-(opus-4-[5-9]|sonnet-4-[6-9])/.test(model);

export async function complete({ apiKey, model }, { system, prompt, maxTokens }) {
  const body = {
    model,
    // Comprendre une demande et choisir dans une liste ne demandent pas une longue réflexion :
    // effort au plus bas (moins cher, plus rapide), et de la marge pour la réflexion qui reste.
    max_tokens: thinksByDefault(model) ? maxTokens + 4096 : maxTokens,
    system,
    messages: [{ role: 'user', content: prompt }],
  };
  if (takesEffort(model)) body.output_config = { effort: 'low' };
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) throw await httpError('anthropic', res, apiKey);
  const data = await res.json();
  const text = (data.content || [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('');
  const u = data.usage || {};
  const input = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
  const usage = { input, output: u.output_tokens || 0 };
  if (data.stop_reason === 'refusal') {
    const err = new LLMError('Claude a refusé de répondre à cette demande.', { provider: 'anthropic', badOutput: true });
    err.usage = usage;
    throw err;
  }
  if (!text.trim() && data.stop_reason === 'max_tokens') {
    const err = new LLMError('Claude a atteint sa limite de longueur avant de répondre.', { provider: 'anthropic', badOutput: true });
    err.usage = usage;
    throw err;
  }
  return { text, usage };
}
