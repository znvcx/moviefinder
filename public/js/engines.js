// Liste et formulaire des moteurs IA (BYOK), communs à l'administration et aux réglages personnels.
import { api } from './api.js';
import { esc, icon, $, toast, toastError } from './ui.js';

const money = (n) => `${n.toLocaleString('fr-FR', { maximumFractionDigits: 4 })}\u00a0$`;
/** Tarif en clair, pour un million de jetons. */
const priceText = (p) => (p.input || p.output ? `Entrée ${money(p.input)}, sortie ${money(p.output)} par million de jetons.` : 'Gratuit.');

let providersCache = null;
const providers = async () => (providersCache ||= (await api.get('/me/providers')).providers);

/**
 * Monte la gestion des moteurs dans `box`. base : '/admin/engines' ou '/me/engines'.
 * onChange est appelé après chaque modification (pour rafraîchir l'état ailleurs).
 */
export async function mountEngines(box, { base, engines, onChange = () => {} }) {
  const P = await providers();
  let list = engines;

  const paint = () => {
    box.innerHTML = `
      ${list.length ? `<ul class="engines">${list.map(item).join('')}</ul>` : '<p class="muted">Aucun moteur pour le moment.</p>'}
      <button type="button" class="btn btn-ghost" data-add>${icon('plus')}<span>Ajouter un moteur</span></button>
      <div class="engine-form-slot"></div>`;
  };

  const item = (e) => `<li class="engine" data-id="${esc(e.id)}">
      <span class="dot dot-${e.status === 'ok' ? 'ok' : 'err'}" title="${e.status === 'ok' ? 'En marche' : 'En erreur'}"></span>
      <span class="engine-main"><b>${esc(e.label)}</b>
        <small>Clé ${esc(e.keyHint || 'aucune')}${e.price ? `. ${priceText(e.price)}` : '. Tarif inconnu.'}</small>
        ${e.status !== 'ok' && e.lastError ? `<small class="danger">${esc(e.lastError)}</small>` : ''}
      </span>
      ${e.isDefault ? '<span class="tag">Par défaut</span>' : `<button type="button" class="link" data-default>Utiliser par défaut</button>`}
      <button type="button" class="btn btn-ghost btn-sm" data-test>Tester</button>
      <button type="button" class="icon-btn" data-edit aria-label="Modifier ${esc(e.label)}">${icon('gear')}</button>
      <button type="button" class="icon-btn" data-del aria-label="Supprimer ${esc(e.label)}">${icon('trash')}</button>
    </li>`;

  const reload = async () => {
    const data = await api.get(base === '/admin/engines' ? '/admin' : '/me/engines');
    list = data.engines;
    paint();
    onChange(list);
  };

  const form = (e = null) => {
    const slot = $('.engine-form-slot', box);
    const provider = e?.provider || 'anthropic';
    slot.innerHTML = `<form class="engine-form card-form">
      <h3>${e ? 'Modifier le moteur' : 'Nouveau moteur'}</h3>
      <label class="field"><span>Fournisseur</span><select name="provider">${Object.entries(P).map(([k, v]) => `<option value="${k}" ${k === provider ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select></label>
      <label class="field" data-base><span>Adresse du serveur</span><input name="baseUrl" type="url" value="${esc(e?.baseUrl || '')}" autocomplete="off" placeholder="https://mon-serveur.exemple/v1"><small>Saisis l'URL de l’API compatible OpenAI accessible depuis le serveur MovieFinder. Une adresse locale nécessite <code>ALLOW_PRIVATE_URLS=true</code> sur l’instance.</small></label>
      <label class="field"><span>Clé API</span><input name="apiKey" type="password" autocomplete="off" spellcheck="false" placeholder="${e ? `Inchangée (${esc(e.keyHint || '')})` : 'Colle ta clé ici'}">
        <small data-keyurl></small></label>
      <div class="field model-field"><label for="engine-model"><b>Modèle</b></label>
        <input type="search" data-filter placeholder="Filtrer la liste" aria-label="Filtrer les modèles" autocomplete="off" hidden>
        <select id="engine-model" data-select></select>
        <input name="model" data-typed aria-label="Nom du modèle" value="${esc(e?.model || '')}" maxlength="120" autocomplete="off" spellcheck="false" placeholder="Nom exact du modèle" hidden>
        <p class="model-price" data-price aria-live="polite"></p>
        <small data-model-note></small>
        <small>Un modèle rapide et peu cher suffit souvent : deux appels par recherche.</small>
        <button type="button" class="link" data-manual hidden></button></div>
      <details><summary>Options</summary>
        <label class="field"><span>Nom affiché</span><input name="label" value="${esc(e?.customLabel || '')}" maxlength="60" placeholder="Facultatif"></label>
        <div class="field-row">
          <label class="field"><span>Texte envoyé à l’IA ($ par million de jetons)</span><input name="priceIn" inputmode="decimal" placeholder="0.15" value="${e?.price?.source === 'custom' ? e.price.input : ''}"></label>
          <label class="field"><span>Texte généré par l’IA ($ par million de jetons)</span><input name="priceOut" inputmode="decimal" placeholder="0.60" value="${e?.price?.source === 'custom' ? e.price.output : ''}"></label>
        </div>
        <p class="muted small">Les jetons sont des morceaux de texte comptés par le fournisseur. Pour estimer le coût, MovieFinder utilise le tarif affiché sous le modèle. Renseigne les deux prix seulement si le tien est différent.</p>
      </details>
      <p class="muted small">La clé est chiffrée sur le serveur et n’est jamais renvoyée au navigateur.</p>
      <div class="form-actions"><button class="btn btn-lamp" type="submit">${e ? 'Enregistrer' : 'Ajouter et tester'}</button><button class="btn btn-ghost" type="button" data-cancel>Annuler</button></div>
    </form>`;
    const f = $('form', slot);
    const select = $('[data-select]', f);
    const filter = $('[data-filter]', f);
    const typed = $('[data-typed]', f);
    const note = $('[data-model-note]', f);
    const manual = $('[data-manual]', f);
    let models = [];
    let asked = '';
    let run = 0;
    let byHand = false;

    const showPrice = () => {
      const m = models.find((x) => x.id === f.model.value.trim());
      const own = e && e.model === f.model.value.trim() && e.provider === f.provider.value ? e.price : null;
      const price = m?.price || (own?.source === 'custom' ? null : own);
      $('[data-price]', f).innerHTML = !f.model.value.trim() || (byHand && !price) ? '' : price ? `<b>${priceText(price)}</b>${price.source === 'openrouter' && f.provider.value !== 'openrouter' ? '<small>Relevé dans le catalogue public d’OpenRouter. Le tarif de ton fournisseur fait foi.</small>' : ''}` : 'Tarif inconnu. Tu peux le saisir dans les options, pour suivre les dépenses.';
    };
    /** Remplit la liste ; le modèle choisi y reste, même filtrée ou absente du fournisseur. */
    const paintModels = () => {
      const words = filter.value.toLowerCase().split(/\s+/).filter(Boolean);
      const cur = f.model.value;
      const opt = (m) => `<option value="${esc(m.id)}" ${m.id === cur ? 'selected' : ''}>${esc(m.name ? `${m.name} (${m.id})` : m.id)}</option>`;
      const shown = models.filter((m) => m.id === cur || words.every((w) => `${m.id} ${m.name || ''}`.toLowerCase().includes(w)));
      const group = (label, l) => (l.length ? `<optgroup label="${label}">${l.map(opt).join('')}</optgroup>` : '');
      const lost = cur && !models.some((m) => m.id === cur);
      select.innerHTML = (lost ? `<option value="${esc(cur)}" selected>${esc(cur)} (absent de la liste)</option>` : '') + group('Conseillés', shown.filter((m) => m.suggested)) + group(shown.some((m) => m.suggested) ? 'Autres modèles' : 'Modèles disponibles', shown.filter((m) => !m.suggested));
    };
    const counted = () => {
      const words = filter.value.trim();
      const n = select.options.length - (words && ![...select.options].some((o) => o.value === f.model.value && words.toLowerCase().split(/\s+/).every((w) => o.textContent.toLowerCase().includes(w))) ? 1 : 0);
      const p = P[f.provider.value];
      note.textContent = !words ? `${models.length} ${models.length > 1 ? 'modèles proposés' : 'modèle proposé'} par ${p.short || p.label}.` : n ? `${n} ${n > 1 ? 'modèles correspondent' : 'modèle correspond'} : choisis dans la liste.` : 'Aucun modèle ne correspond.';
    };
    const layout = () => {
      const ready = models.length > 0;
      select.hidden = byHand;
      typed.hidden = !byHand;
      select.disabled = !ready;
      filter.hidden = byHand || models.length < 25;
      manual.hidden = byHand && !ready;
      manual.textContent = byHand ? 'Choisir dans la liste' : 'Saisir le nom à la main';
      showPrice();
    };
    const waiting = (text, state = '') => {
      models = [];
      select.innerHTML = `<option value="">${esc(text)}</option>`;
      note.textContent = state;
      note.classList.remove('danger');
      layout();
    };
    /** Demande les modèles au fournisseur dès que la saisie le permet. */
    const load = async () => {
      const provider = f.provider.value;
      const p = P[provider];
      const apiKey = f.apiKey.value.trim();
      const baseUrl = f.baseUrl.value.trim();
      const stored = e && e.provider === provider && (!p.custom || e.baseUrl === baseUrl);
      const sign = JSON.stringify([provider, apiKey, p.custom ? baseUrl : '']);
      if (sign === asked) return;
      asked = sign;
      const mine = ++run;
      if (p.custom ? !baseUrl || !f.baseUrl.validity.valid : !apiKey && !stored && provider !== 'openrouter') return waiting(p.custom ? 'Indique d’abord l’adresse du serveur' : 'Colle d’abord ta clé');
      waiting('Lecture des modèles…');
      try {
        const r = await api.post(`${base}/models`, { provider, apiKey: apiKey || undefined, baseUrl: p.custom ? baseUrl : undefined, engine: e?.id });
        if (mine !== run) return;
        if (!r.models.length) throw new Error('Aucun modèle utilisable dans la réponse du fournisseur.');
        models = r.models;
        if (!f.model.value) f.model.value = models[0].id;
        filter.value = '';
        paintModels();
        counted();
        layout();
      } catch (err) {
        if (mine !== run) return;
        asked = '';
        waiting('Liste indisponible');
        note.textContent = err.message;
        note.classList.add('danger');
        // Un moteur déjà réglé garde son modèle : seule la liste manque.
        if (e?.model && f.model.value === e.model) select.innerHTML = `<option>${esc(e.model)}</option>`;
      }
    };
    const sync = () => {
      const p = P[f.provider.value];
      $('[data-base]', f).hidden = !p.custom;
      const ku = $('[data-keyurl]', f);
      ku.innerHTML = p.keyUrl ? `Où la trouver : <a href="${esc(p.keyUrl)}" target="_blank" rel="noopener noreferrer">${esc(new URL(p.keyUrl).hostname)}</a>` : p.custom ? 'Facultative pour un serveur local (Ollama, LM Studio). Pour Infomaniak, hébergé en Suisse : un jeton API de portée « ai-tools », et l’adresse <code>https://api.infomaniak.com/2/ai/IDENTIFIANT/openai/v1</code> avec l’identifiant de ton produit AI Tools.' : '';
      load();
    };
    let timer;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(load, 700);
    };
    f.provider.addEventListener('change', () => {
      // Une clé ne vaut que pour son fournisseur : elle ne doit pas partir chez un autre.
      f.apiKey.value = '';
      f.model.value = e?.provider === f.provider.value ? e.model : '';
      byHand = false;
      sync();
    });
    f.apiKey.addEventListener('input', soon);
    // Pas pendant la frappe de l'adresse : la clé partirait vers un domaine à moitié écrit.
    f.apiKey.addEventListener('change', load);
    f.baseUrl.addEventListener('change', load);
    select.addEventListener('change', () => {
      f.model.value = select.value;
      showPrice();
    });
    filter.addEventListener('input', () => {
      paintModels();
      counted();
    });
    // Entrée dans le filtre ne doit pas enregistrer le moteur.
    filter.addEventListener('keydown', (ev) => ev.key === 'Enter' && ev.preventDefault());
    typed.addEventListener('input', showPrice);
    manual.addEventListener('click', () => {
      byHand = !byHand;
      if (!byHand) paintModels();
      layout();
      (byHand ? typed : select).focus();
    });
    sync();
    f.querySelector('[data-cancel]').addEventListener('click', () => (slot.innerHTML = ''));
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!f.model.value.trim()) return toastError(new Error('Choisis un modèle.'));
      const btn = f.querySelector('[type=submit]');
      btn.disabled = true;
      const body = { provider: f.provider.value, model: f.model.value, baseUrl: f.baseUrl.value || undefined, label: f.label.value, priceIn: f.priceIn.value, priceOut: f.priceOut.value };
      if (f.apiKey.value) body.apiKey = f.apiKey.value;
      try {
        const saved = e ? await api.patch(`${base}/${e.id}`, body) : await api.post(base, body);
        slot.innerHTML = '';
        await reload();
        if (!e) await test(saved.id);
        else toast('Moteur enregistré.');
      } catch (err) {
        toastError(err);
        btn.disabled = false;
      }
    });
    f.provider.focus();
  };

  const test = async (id) => {
    const li = $(`[data-id="${CSS.escape(id)}"]`, box);
    const b = li?.querySelector('[data-test]');
    if (b) {
      b.disabled = true;
      b.textContent = 'Test…';
    }
    try {
      const r = await api.post(`${base}/${id}/test`);
      toast(`Le moteur répond en ${(r.ms / 1000).toFixed(1).replace('.', ',')} s : « ${r.answer} ».`, { kind: 'ok' });
    } catch (err) {
      toastError(err);
    }
    await reload();
  };

  box.addEventListener('click', async (ev) => {
    const li = ev.target.closest('[data-id]');
    const id = li?.dataset.id;
    const def = ev.target.closest('[data-default]');
    const del = ev.target.closest('[data-del]');
    if (ev.target.closest('[data-add]')) form();
    else if (ev.target.closest('[data-test]')) test(id);
    else if (ev.target.closest('[data-edit]')) form(list.find((x) => x.id === id));
    else if (def) {
      def.disabled = true;
      try {
        await api.post(`${base}/${id}/default`);
        await reload();
      } catch (err) {
        def.disabled = false;
        toastError(err);
      }
    } else if (del && confirm('Supprimer ce moteur et sa clé ?')) {
      del.disabled = true;
      try {
        await api.del(`${base}/${id}`);
        await reload();
      } catch (err) {
        del.disabled = false;
        toastError(err);
      }
    }
  });
  paint();
}
