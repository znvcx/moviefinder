// Liste et formulaire des moteurs IA (BYOK), communs à l'administration et aux réglages personnels.
import { api } from './api.js';
import { esc, icon, $, toast, toastError } from './ui.js';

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
        <small>Clé ${esc(e.keyHint || 'aucune')}${e.price ? `, ${e.price.input} $ / ${e.price.output} $ par million de jetons` : ', tarif inconnu'}</small>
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
      <label class="field"><span>Modèle</span><input name="model" list="models" value="${esc(e?.model || P[provider].models[0] || '')}" required autocomplete="off"><datalist id="models"></datalist>
        <small>Un modèle rapide et peu cher suffit souvent : deux appels par recherche.</small></label>
      <label class="field" data-base><span>Adresse du serveur</span><input name="baseUrl" type="url" value="${esc(e?.baseUrl || '')}" placeholder="https://mon-serveur.exemple/v1"><small>Saisis l'URL de l'API compatible OpenAI accessible depuis le serveur MovieFinder. Une adresse locale nécessite <code>ALLOW_PRIVATE_URLS=true</code> sur l'instance.</small></label>
      <label class="field"><span>Clé API</span><input name="apiKey" type="password" autocomplete="off" spellcheck="false" placeholder="${e ? `Inchangée (${esc(e.keyHint || '')})` : 'Colle ta clé ici'}">
        <small data-keyurl></small></label>
      <details><summary>Options</summary>
        <label class="field"><span>Nom affiché</span><input name="label" value="${esc(e?.customLabel || '')}" maxlength="60" placeholder="Facultatif"></label>
        <div class="field-row">
          <label class="field"><span>Texte envoyé à l’IA ($ par million de jetons)</span><input name="priceIn" inputmode="decimal" placeholder="0.15" value="${e?.price?.source === 'custom' ? e.price.input : ''}"></label>
          <label class="field"><span>Texte généré par l’IA ($ par million de jetons)</span><input name="priceOut" inputmode="decimal" placeholder="0.60" value="${e?.price?.source === 'custom' ? e.price.output : ''}"></label>
        </div>
        <p class="muted small">Les jetons sont des morceaux de texte comptés par le fournisseur. Pour estimer le coût, MovieFinder utilise le tarif connu du modèle s’il est disponible. Renseigne les deux prix pour utiliser à la place le tarif de ton fournisseur.</p>
      </details>
      <p class="muted small">La clé est chiffrée sur le serveur et n'est jamais renvoyée au navigateur.</p>
      <div class="form-actions"><button class="btn btn-lamp" type="submit">${e ? 'Enregistrer' : 'Ajouter et tester'}</button><button class="btn btn-ghost" type="button" data-cancel>Annuler</button></div>
    </form>`;
    const f = $('form', slot);
    const sync = () => {
      const p = P[f.provider.value];
      $('#models', f).innerHTML = p.models.map((m) => `<option value="${esc(m)}">`).join('');
      $('[data-base]', f).hidden = !p.custom;
      const ku = $('[data-keyurl]', f);
      ku.innerHTML = p.keyUrl ? `Où la trouver : <a href="${esc(p.keyUrl)}" target="_blank" rel="noopener noreferrer">${esc(new URL(p.keyUrl).hostname)}</a>` : p.custom ? 'Facultative pour un serveur local (Ollama, LM Studio).' : '';
    };
    f.provider.addEventListener('change', () => {
      f.model.value = P[f.provider.value].models[0] || '';
      sync();
    });
    sync();
    f.querySelector('[data-cancel]').addEventListener('click', () => (slot.innerHTML = ''));
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault();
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
    f.model.focus();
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
      toast(`Le moteur répond en ${(r.ms / 1000).toFixed(1).replace('.', ',')} s : « ${r.answer} ».`, { kind: 'ok' });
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
