// Panneau de configuration dynamique en temps réel pour l'administration.
// Rendu guidé par le schéma typé envoyé par /api/admin/config.
import { api } from '../api.js';
import { state } from '../state.js';
import { setRuntimeConfig, setPreviewConfig } from '../config.js';
import { esc, $, $$, icon, toast, toastError } from '../ui.js';
import { modal } from '../components.js';

const REDACTED = '__REDACTED__';
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const SAFE_URL_RE = /^https?:\/\//i;

const ACTION_LABELS = {
  update: 'Mise à jour',
  reset_section: 'Réinitialisation de section',
  reset_all: 'Réinitialisation globale',
  import: 'Import JSON',
  rollback: 'Retour arrière',
};

const deepClone = (v) => JSON.parse(JSON.stringify(v));
const equalVal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function formatValue(def, val) {
  if (def?.secret) {
    if (val && typeof val === 'object') return val.configured ? `Configuré (${val.hint || '••••'})` : 'Non configuré';
    return val === REDACTED ? '•••• (masqué)' : val ? 'Configuré (masqué)' : 'Vide';
  }
  if (typeof val === 'boolean') return val ? 'Activé' : 'Désactivé';
  if (Array.isArray(val)) return val.length ? val.join(', ') : '(vide)';
  if (val === '' || val === null || val === undefined) return '(vide)';
  if (def?.type === 'select' && def.options) {
    const found = def.options.find(([k]) => k === String(val));
    if (found) return found[1];
  }
  return def?.unit ? `${val} ${def.unit}` : String(val);
}

/** Texte court avec **gras** et `code`, sans autre balise : tout le reste est échappé. */
const inline = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<code>$1</code>');

/** Mode d'emploi d'un domaine (étapes, liens, bouton d'essai), décrit dans le schéma. */
function renderGuide(dom) {
  const g = dom.guide;
  if (!g) return '';
  return `<div class="cfg-guide" data-guide="${esc(dom.id)}">
    <h4>${esc(g.title)}</h4>
    <ol>${g.steps.map((t) => `<li>${inline(t)}</li>`).join('')}</ol>
    ${g.links?.length ? `<p class="cfg-guide-links">${g.links.map((l) => `<a class="link" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.label)}</a>`).join(' · ')}</p>` : ''}
    ${g.note ? `<p class="muted small">${icon('lock')} ${esc(g.note)}</p>` : ''}
    ${g.action ? `<div class="cfg-guide-action"><button type="button" class="btn btn-ghost btn-sm" data-guide-action="${esc(dom.id)}">${esc(g.action.label)}</button><p class="small" data-guide-result="${esc(dom.id)}" role="status" aria-live="polite"></p></div>` : ''}
  </div>`;
}

function validateField(def, raw) {
  switch (def.type) {
    case 'boolean':
      return typeof raw === 'boolean' ? null : 'Valeur booléenne attendue.';
    case 'color':
      return COLOR_RE.test(String(raw || '').trim()) ? null : 'Format hexadécimal attendu (#rrggbb).';
    case 'number':
    case 'range': {
      const n = Number(raw);
      const min = def.min ?? -Infinity;
      const max = def.allowInputMax ?? def.max ?? Infinity;
      if (raw === '' || !Number.isFinite(n)) return 'Nombre attendu.';
      if (n < min || n > max) return `Doit être entre ${min} et ${max}.`;
      return null;
    }
    case 'text':
    case 'textarea': {
      const v = String(raw || '').trim();
      if (def.required && !v) return 'Ce champ ne peut pas être vide.';
      if (v && def.pattern && !new RegExp(def.pattern).test(def.lowercase ? v.toLowerCase() : v)) return def.patternError || 'Format invalide.';
      return null;
    }
    case 'url': {
      const s = String(raw || '').trim();
      if (!s) return null;
      return SAFE_URL_RE.test(s) ? null : 'URL invalide (http:// ou https://).';
    }
    default:
      return null;
  }
}

export async function mountConfigPanel(container, { onSaved } = {}) {
  container.innerHTML = '<p class="muted small">Chargement de la configuration…</p>';
  let payload;
  try {
    payload = await api.get('/admin/config');
  } catch (err) {
    container.innerHTML = `<p class="warn-line">${esc(err.message)}</p>`;
    return () => {};
  }

  let schema = payload.schema;
  let saved = deepClone(payload.values);
  let draft = deepClone(payload.values);
  let secretEdits = new Map(); // key → new plaintext string (never pre-filled)
  let audit = payload.audit || [];
  let tmdb = payload.tmdb || { configured: false, fromEnv: false, hint: null };
  let activeDomain = 'all';
  let search = '';
  let onlyModified = false;
  let previewOn = false;
  let expandedDomains = new Set(schema.domains.map((d) => d.id));

  const fieldByKey = new Map(schema.fields.map((f) => [f.key, f]));

  const isDirty = (def) => {
    if (def.secret) return secretEdits.has(def.key);
    return !equalVal(draft[def.key], saved[def.key]);
  };

  const isNonDefault = (def) => {
    if (def.secret) return !!saved[def.key]?.configured;
    return !equalVal(saved[def.key], def.default);
  };

  const dirtyList = () => {
    const out = [];
    for (const def of schema.fields) {
      if (!isDirty(def)) continue;
      if (def.secret) {
        out.push({ def, from: saved[def.key], to: secretEdits.get(def.key) ? REDACTED : '' });
      } else {
        out.push({ def, from: saved[def.key], to: draft[def.key] });
      }
    }
    return out;
  };

  const validationErrors = () => {
    const errs = new Map();
    for (const def of schema.fields) {
      if (def.secret) continue;
      const err = validateField(def, draft[def.key]);
      if (err) errs.set(def.key, err);
    }
    return errs;
  };

  // Texte de la barre : une valeur invalide bloque la publication même si son champ est hors de l'écran, on la nomme.
  const barText = (dirty, errs) => {
    if (!dirty.length) return 'Aperçu actif (aucune modification en attente)';
    const s = dirty.length > 1 ? 's' : '';
    const count = `${dirty.length} modification${s} non enregistrée${s}`;
    if (!errs.size) return count;
    const def = fieldByKey.get(errs.keys().next().value);
    const domain = schema.domains.find((d) => d.id === def.domain)?.label || def.domain;
    const others = errs.size > 1 ? ` et ${errs.size - 1} autre${errs.size > 2 ? 's' : ''}` : '';
    return `${count}. Publication bloquée, à corriger : « ${def.label} » (${domain})${others}.`;
  };

  const syncPreview = () => {
    if (!previewOn) return setPreviewConfig(null);
    const pub = {};
    for (const def of schema.fields) {
      if (def.public && !def.secret) pub[def.key] = draft[def.key];
    }
    setPreviewConfig(pub);
  };

  const patchFromDirty = () => {
    const patch = {};
    for (const item of dirtyList()) {
      patch[item.def.key] = item.def.secret ? secretEdits.get(item.def.key) : draft[item.def.key];
    }
    return patch;
  };

  let publishing = 0; // PATCH en cours : un effacement déjà envoyé ne peut plus être annulé.

  // Effacement en attente = brouillon vide (la saisie vide, elle, retire le brouillon).
  const secretUi = (key) => {
    const info = saved[key] || { configured: false, hint: null };
    const clearing = secretEdits.get(key) === '';
    let placeholder = 'Aucun secret enregistré';
    if (clearing) placeholder = 'Sera effacé à l’enregistrement';
    else if (info.configured) placeholder = `Configuré (${info.hint || '••••'}) — saisir pour remplacer`;
    return { configured: info.configured, placeholder, button: clearing ? 'Conserver' : 'Effacer', locked: clearing && publishing > 0 };
  };

  const syncSecretControl = (key) => {
    const { placeholder, button, locked } = secretUi(key);
    const input = $(`[data-key-secret="${CSS.escape(key)}"]`, container);
    if (input) input.placeholder = placeholder;
    const btn = $(`[data-clear-secret="${CSS.escape(key)}"]`, container);
    if (btn) {
      btn.textContent = button;
      btn.disabled = locked;
    }
  };

  function renderControl(def) {
    const id = `cfg-${def.key.replace(/[^a-z0-9]/gi, '-')}`;
    const val = draft[def.key];

    if (def.type === 'boolean') {
      return `<label class="cfg-switch" for="${id}">
        <input id="${id}" type="checkbox" data-key="${esc(def.key)}" ${val ? 'checked' : ''}>
        <span class="cfg-switch-track" aria-hidden="true"></span>
        <span class="cfg-switch-label">${val ? 'Activé' : 'Désactivé'}</span>
      </label>`;
    }

    if (def.type === 'color') {
      const hex = COLOR_RE.test(String(val || '')) ? val : def.default;
      return `<div class="cfg-color">
        <input id="${id}" type="color" data-key="${esc(def.key)}" value="${esc(hex)}" aria-label="${esc(def.label)}">
        <input type="text" class="cfg-color-hex" data-key-hex="${esc(def.key)}" value="${esc(val)}" maxlength="7" spellcheck="false" autocomplete="off" aria-label="Code hexadécimal de ${esc(def.label)}">
      </div>`;
    }

    if (def.type === 'range') {
      const min = def.min ?? 0;
      const max = def.max ?? 100;
      const step = def.step ?? 1;
      const clamped = Math.max(min, Math.min(max, Number(val) || 0));
      return `<div class="cfg-range">
        <input id="${id}" type="range" data-key="${esc(def.key)}" min="${min}" max="${max}" step="${step}" value="${clamped}">
        <div class="cfg-range-num">
          <input type="number" data-key-num="${esc(def.key)}" min="${min}" max="${def.allowInputMax ?? max}" step="${step}" value="${esc(val)}" aria-label="Valeur numérique de ${esc(def.label)}">
          ${def.unit ? `<span class="muted small">${esc(def.unit)}</span>` : ''}
        </div>
      </div>`;
    }

    if (def.type === 'number') {
      return `<div class="cfg-num">
        <input id="${id}" type="number" data-key="${esc(def.key)}" min="${def.min ?? 0}" max="${def.max ?? 100000}" step="${def.step ?? 1}" value="${esc(val)}">
        ${def.unit ? `<span class="muted small">${esc(def.unit)}</span>` : ''}
      </div>`;
    }

    if (def.type === 'select') {
      return `<select id="${id}" data-key="${esc(def.key)}">
        ${(def.options || []).map(([k, l]) => `<option value="${esc(k)}" ${String(val) === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}
      </select>`;
    }

    if (def.type === 'textarea') {
      return `<textarea id="${id}" rows="2" data-key="${esc(def.key)}" maxlength="${def.maxLength ?? 500}">${esc(val)}</textarea>`;
    }

    if (def.type === 'url') {
      return `<input id="${id}" type="url" data-key="${esc(def.key)}" maxlength="${def.maxLength ?? 300}" value="${esc(val)}" placeholder="https://…" spellcheck="false" autocomplete="off">`;
    }

    if (def.type === 'secret') {
      const ui = secretUi(def.key);
      const pending = secretEdits.has(def.key);
      return `<div class="cfg-secret">
        <input id="${id}" type="password" data-key-secret="${esc(def.key)}" maxlength="${def.maxLength ?? 256}" placeholder="${esc(ui.placeholder)}" autocomplete="new-password" spellcheck="false" value="${pending ? esc(secretEdits.get(def.key)) : ''}">
        ${ui.configured ? `<button type="button" class="btn btn-ghost btn-sm" data-clear-secret="${esc(def.key)}" ${ui.locked ? 'disabled' : ''}>${ui.button}</button>` : ''}
      </div>`;
    }

    if (def.type === 'list') {
      const items = Array.isArray(val) ? val : [];
      return `<div class="cfg-list" data-list="${esc(def.key)}">
        <div class="cfg-list-chips">
          ${items.length ? items.map((it, i) => `<span class="cfg-chip">${esc(it)}<button type="button" data-list-rm="${esc(def.key)}" data-idx="${i}" aria-label="Retirer ${esc(it)}">×</button></span>`).join('') : '<span class="muted small">Aucun élément (valeurs par défaut utilisées).</span>'}
        </div>
        <div class="cfg-list-add">
          <input id="${id}" type="text" maxlength="${def.itemMaxLength ?? 60}" placeholder="Ajouter un élément…" data-list-input="${esc(def.key)}">
          <button type="button" class="btn btn-ghost btn-sm" data-list-add="${esc(def.key)}">${icon('plus')}<span>Ajouter</span></button>
        </div>
      </div>`;
    }

    return `<input id="${id}" type="text" data-key="${esc(def.key)}" maxlength="${def.maxLength ?? 500}" value="${esc(val)}" ${def.placeholder ? `placeholder="${esc(def.placeholder)}"` : ''} ${def.required ? 'required' : ''} spellcheck="false">`;
  }

  function renderField(def, errs) {
    const dirty = isDirty(def);
    const modified = isNonDefault(def);
    const err = errs.get(def.key);
    const defText = def.secret ? 'Vide (non configuré)' : formatValue(def, def.default);
    const id = `cfg-${def.key.replace(/[^a-z0-9]/gi, '-')}`;
    return `<div class="cfg-row${dirty ? ' is-dirty' : ''}${err ? ' is-error' : ''}" data-row="${esc(def.key)}">
      <div class="cfg-meta">
        <div class="cfg-label-line">
          <label class="cfg-label" for="${id}">${esc(def.label)}</label>
          <span class="cfg-tip" tabindex="0" title="${esc(def.description)}" aria-label="${esc(def.description)}">?</span>
          ${dirty ? '<span class="cfg-badge cfg-badge-draft">Brouillon</span>' : modified ? '<span class="cfg-badge">Personnalisé</span>' : ''}
          ${def.secret ? `<span class="cfg-badge cfg-badge-sec">${icon('lock')} Secret</span>` : ''}
        </div>
        <p class="cfg-desc">${esc(def.description)}</p>
        ${def.help ? `<p class="cfg-help">${icon('info')}<span>${esc(def.help)}</span></p>` : ''}
        <p class="cfg-default">Par défaut : <code>${esc(defText)}</code></p>
      </div>
      <div class="cfg-control">
        ${renderControl(def)}
        ${err ? `<p class="cfg-err" role="alert">${esc(err)}</p>` : ''}
      </div>
    </div>`;
  }

  function filteredFields() {
    const q = search.trim().toLowerCase();
    return schema.fields.filter((def) => {
      if (activeDomain !== 'all' && def.domain !== activeDomain) return false;
      if (onlyModified && !isDirty(def) && !isNonDefault(def)) return false;
      if (!q) return true;
      const dom = schema.domains.find((d) => d.id === def.domain);
      return (
        def.label.toLowerCase().includes(q) ||
        def.key.toLowerCase().includes(q) ||
        def.description.toLowerCase().includes(q) ||
        (dom?.label || '').toLowerCase().includes(q)
      );
    });
  }

  function updateStatusBar() {
    const dirty = dirtyList();
    const errs = validationErrors();
    const bar = $('[data-cfg-bar]', container);
    if (!bar) return;
    bar.hidden = dirty.length === 0 && !previewOn;
    const countEl = $('[data-dirty-count]', bar);
    if (countEl) countEl.textContent = barText(dirty, errs);
    const saveBtn = $('[data-cfg-save]', bar);
    if (saveBtn) saveBtn.disabled = dirty.length === 0 || errs.size > 0;
    const diffBtn = $('[data-cfg-diff]', bar);
    if (diffBtn) diffBtn.disabled = dirty.length === 0;
  }

  function render() {
    const errs = validationErrors();
    const list = filteredFields();
    const dirty = dirtyList();
    const grouped = new Map();
    for (const dom of schema.domains) {
      const items = list.filter((f) => f.domain === dom.id);
      if (items.length) grouped.set(dom.id, { dom, items });
    }

    container.innerHTML = `<div class="cfg-panel">
      <div class="cfg-toolbar">
        <div class="cfg-search-wrap">
          ${icon('search')}
          <input type="search" class="cfg-search" data-cfg-search placeholder="Rechercher un paramètre (couleur, quota, cache, texte…)" value="${esc(search)}" aria-label="Rechercher un paramètre">
        </div>
        <div class="cfg-toolbar-actions">
          <label class="cfg-filter-pill">
            <input type="checkbox" data-cfg-only-mod ${onlyModified ? 'checked' : ''}>
            <span>Modifiés uniquement</span>
          </label>
          <label class="cfg-filter-pill cfg-preview-pill${previewOn ? ' on' : ''}">
            <input type="checkbox" data-cfg-preview ${previewOn ? 'checked' : ''}>
            <span>${icon('eye')} Prévisualiser</span>
          </label>
        </div>
      </div>

      <div class="cfg-domain-tabs" role="tablist" aria-label="Domaines de configuration">
        <button type="button" role="tab" class="cfg-tab${activeDomain === 'all' ? ' on' : ''}" data-domain="all" aria-selected="${activeDomain === 'all'}">Tout (${schema.fields.length})</button>
        ${schema.domains.map((dom) => {
          const domDirty = schema.fields.filter((f) => f.domain === dom.id && isDirty(f)).length;
          return `<button type="button" role="tab" class="cfg-tab${activeDomain === dom.id ? ' on' : ''}" data-domain="${dom.id}" aria-selected="${activeDomain === dom.id}">
            ${esc(dom.label)}${domDirty ? ` <span class="cfg-dot">${domDirty}</span>` : ''}
          </button>`;
        }).join('')}
      </div>

      <div class="cfg-quick-bar">
        <div class="cfg-quick-left">
          <button type="button" class="link small" data-cfg-expand>Tout déplier</button>
          <span class="muted small">·</span>
          <button type="button" class="link small" data-cfg-collapse>Tout replier</button>
          <span class="muted small">·</span>
          <span class="muted small">Version de config : <b>v${payload.version}</b></span>
        </div>
        <div class="cfg-quick-right">
          <button type="button" class="btn btn-ghost btn-sm" data-cfg-export>${icon('download')}<span>Exporter JSON</span></button>
          <button type="button" class="btn btn-ghost btn-sm" data-cfg-import>${icon('upload')}<span>Importer JSON</span></button>
          <button type="button" class="btn btn-ghost btn-sm" data-cfg-history>${icon('history')}<span>Historique (${audit.length})</span></button>
          <button type="button" class="btn btn-ghost btn-sm danger" data-cfg-reset="all">${icon('refresh')}<span>Tout réinitialiser</span></button>
        </div>
      </div>

      <div class="cfg-sections">
        ${grouped.size === 0 ? '<p class="muted cfg-empty">Aucun paramètre ne correspond à ta recherche.</p>' : ''}
        ${[...grouped.values()].map(({ dom, items }) => {
          const isOpen = activeDomain !== 'all' || search.trim() !== '' || expandedDomains.has(dom.id);
          return `<details class="cfg-section" data-section="${dom.id}" ${isOpen ? 'open' : ''}>
            <summary class="cfg-section-head">
              <div>
                <h3>${esc(dom.label)}</h3>
                <p class="muted small">${esc(dom.description)}</p>
              </div>
              <div class="cfg-section-meta">
                <span class="muted small">${items.length} réglage${items.length > 1 ? 's' : ''}</span>
                <button type="button" class="link small" data-cfg-reset="${dom.id}">Réinitialiser la section</button>
              </div>
            </summary>
            <div class="cfg-section-body">
              ${dom.id === 'integrations' ? `<div class="cfg-readonly-note">
                ${icon('lock')}
                <span>Clé API TMDB : ${tmdb.configured ? `<b>configurée</b> (${esc(tmdb.hint || '••••')}${tmdb.fromEnv ? ', via environnement' : ', chiffrée en base'})` : '<b>non configurée</b>'}. Gérée dans l’onglet « Base & IA ».</span>
              </div>` : ''}
              ${renderGuide(dom)}
              ${items.map((def) => renderField(def, errs)).join('')}
            </div>
          </details>`;
        }).join('')}
      </div>

      <div class="cfg-sticky-bar" data-cfg-bar ${dirty.length === 0 && !previewOn ? 'hidden' : ''}>
        <div class="cfg-bar-info">
          <span class="cfg-bar-dot"></span>
          <span data-dirty-count>${esc(barText(dirty, errs))}</span>
        </div>
        <div class="cfg-bar-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-cfg-discard>Annuler</button>
          <button type="button" class="btn btn-ghost btn-sm" data-cfg-diff ${dirty.length === 0 ? 'disabled' : ''}>Avant / Après</button>
          <button type="button" class="btn btn-lamp btn-sm" data-cfg-save ${dirty.length === 0 || errs.size > 0 ? 'disabled' : ''}>Enregistrer / Publier</button>
        </div>
      </div>
    </div>`;

    bindEvents();
  }

  function refreshRow(key) {
    const def = fieldByKey.get(key);
    if (!def) return;
    const row = $(`[data-row="${CSS.escape(key)}"]`, container);
    if (row) {
      const errs = validationErrors();
      const dirty = isDirty(def);
      const err = errs.get(key);
      row.classList.toggle('is-dirty', dirty);
      row.classList.toggle('is-error', !!err);
      const errEl = $('.cfg-err', row);
      if (err) {
        if (errEl) errEl.textContent = err;
        else {
          const p = document.createElement('p');
          p.className = 'cfg-err';
          p.setAttribute('role', 'alert');
          p.textContent = err;
          $('.cfg-control', row)?.append(p);
        }
      } else {
        errEl?.remove();
      }
      const badgeWrap = $('.cfg-label-line', row);
      const oldBadge = badgeWrap?.querySelector('.cfg-badge:not(.cfg-badge-sec)');
      if (dirty) {
        if (oldBadge) {
          oldBadge.textContent = 'Brouillon';
          oldBadge.className = 'cfg-badge cfg-badge-draft';
        } else if (badgeWrap) {
          badgeWrap.insertAdjacentHTML('beforeend', '<span class="cfg-badge cfg-badge-draft">Brouillon</span>');
        }
      } else if (isNonDefault(def)) {
        if (oldBadge) {
          oldBadge.textContent = 'Personnalisé';
          oldBadge.className = 'cfg-badge';
        } else if (badgeWrap) {
          badgeWrap.insertAdjacentHTML('beforeend', '<span class="cfg-badge">Personnalisé</span>');
        }
      } else {
        oldBadge?.remove();
      }
    }
    syncPreview();
    updateStatusBar();
  }

  async function saveChanges() {
    const dirty = dirtyList();
    if (!dirty.length) return;
    const errs = validationErrors();
    if (errs.size) {
      toast('Corrige les valeurs invalides avant de publier.', { kind: 'error' });
      return;
    }
    const saveBtn = $('[data-cfg-save]', container);
    if (saveBtn) saveBtn.disabled = true;
    const syncPendingSecrets = () => {
      for (const key of secretEdits.keys()) syncSecretControl(key);
    };
    try {
      const values = patchFromDirty();
      publishing++;
      syncPendingSecrets();
      const res = await api.patch('/admin/config', { values });
      saved = deepClone(res.values);
      draft = deepClone(res.values);
      secretEdits.clear();
      audit = res.audit || audit;
      payload.version = res.version;
      previewOn = false;
      setPreviewConfig(null);
      setRuntimeConfig(res.publicConfig, res.version);
      if (state.about) state.about.name = saved.instanceName;
      toast(`${res.updated} paramètre${res.updated > 1 ? 's' : ''} publié${res.updated > 1 ? 's' : ''} en temps réel.`, { kind: 'ok' });
      onSaved?.(res);
      render();
    } catch (err) {
      toastError(err);
      if (saveBtn) saveBtn.disabled = false;
    } finally {
      publishing--;
      syncPendingSecrets();
    }
  }

  function showDiffModal() {
    const dirty = dirtyList();
    if (!dirty.length) return;
    const rows = dirty
      .map(
        ({ def, from, to }) => `<tr>
        <td><b>${esc(def.label)}</b><small>${esc(def.key)}</small></td>
        <td><code>${esc(formatValue(def, from))}</code></td>
        <td><code>${esc(formatValue(def, to))}</code></td>
      </tr>`
      )
      .join('');
    const dlg = modal(
      'Aperçu Avant / Après',
      `<p class="muted small">Vérifie les modifications avant de les publier sur l’application.</p>
      <table class="users cfg-diff-table"><thead><tr><th>Paramètre</th><th>Actuel</th><th>Nouveau</th></tr></thead><tbody>${rows}</tbody></table>
      <div class="form-actions"><button type="button" class="btn btn-lamp" data-confirm-publish>Enregistrer / Publier</button></div>`
    );
    $('[data-confirm-publish]', dlg).addEventListener('click', async () => {
      dlg.close();
      await saveChanges();
    });
  }

  async function resetDomain(domain) {
    const label = domain === 'all' ? 'tous les paramètres de l’application' : `la section « ${schema.domains.find((d) => d.id === domain)?.label || domain} »`;
    const dlg = modal(
      'Restaurer les valeurs par défaut',
      `<p>Veux-tu vraiment réinitialiser ${esc(label)} aux valeurs d’origine ? Les clés secrètes ne sont pas effacées.</p>
      <div class="form-actions"><button type="button" class="btn btn-danger" data-confirm-reset>Restaurer par défaut</button></div>`
    );
    $('[data-confirm-reset]', dlg).addEventListener('click', async () => {
      dlg.close();
      try {
        const res = await api.post('/admin/config/reset', { domain });
        saved = deepClone(res.values);
        draft = deepClone(res.values);
        secretEdits.clear();
        audit = res.audit || audit;
        payload.version = res.version;
        previewOn = false;
        setPreviewConfig(null);
        setRuntimeConfig(res.publicConfig, res.version);
        toast('Valeurs par défaut restaurées.', { kind: 'ok' });
        onSaved?.(res);
        render();
      } catch (err) {
        toastError(err);
      }
    });
  }

  // Libellé lisible d'un paramètre ; l'identifiant ne sert qu'à défaut (paramètre disparu du schéma).
  const labelOf = (key, fallback) => fieldByKey.get(key)?.label || fallback || key;

  function showHistoryModal() {
    const body = audit.length
      ? `<div class="cfg-audit-list">${audit
          .map(
            (a) => `<article class="cfg-audit-item">
            <div class="cfg-audit-top">
              <div>
                <b>${esc(ACTION_LABELS[a.action] || a.action)}</b> · <span class="muted small">${esc(a.author)}</span>
                <p class="small muted">${esc(a.summary)}</p>
              </div>
              <div class="cfg-audit-right">
                <small class="muted">${esc(a.createdAt)}</small>
                ${a.action !== 'rollback' ? `<button type="button" class="btn btn-ghost btn-sm" data-rollback="${a.id}">Revenir avant</button>` : ''}
              </div>
            </div>
            <ul class="cfg-audit-diff">
              ${(a.diff || []).map((d) => `<li>${esc(labelOf(d.key, d.label))} : <span>${esc(formatValue(fieldByKey.get(d.key), d.from))}</span> → <b>${esc(formatValue(fieldByKey.get(d.key), d.to))}</b></li>`).join('')}
            </ul>
          </article>`
          )
          .join('')}</div>`
      : '<p class="muted small">Aucune modification enregistrée pour le moment.</p>';
    const dlg = modal('Historique des modifications', body);
    dlg.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-rollback]');
      if (!btn) return;
      const id = btn.dataset.rollback;
      if (!confirm('Revenir aux valeurs enregistrées juste avant cette modification ?')) return;
      btn.disabled = true;
      try {
        const res = await api.post(`/admin/config/rollback/${id}`);
        saved = deepClone(res.values);
        draft = deepClone(res.values);
        secretEdits.clear();
        audit = res.audit || audit;
        payload.version = res.version;
        setPreviewConfig(null);
        setRuntimeConfig(res.publicConfig, res.version);
        toast('Configuration restaurée.', { kind: 'ok' });
        dlg.close();
        onSaved?.(res);
        render();
      } catch (err) {
        toastError(err);
        btn.disabled = false;
      }
    });
  }

  async function doExport() {
    try {
      const res = await fetch('api/admin/config/export', {
        credentials: 'same-origin',
        headers: { 'x-moviefinder': '1' },
      });
      if (!res.ok) throw new Error('Export impossible.');
      const url = URL.createObjectURL(await res.blob());
      const a = Object.assign(document.createElement('a'), {
        href: url,
        download: `moviefinder-config-${new Date().toISOString().slice(0, 10)}.json`,
      });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast('Configuration exportée (secrets masqués).', { kind: 'ok' });
    } catch (err) {
      toastError(err);
    }
  }

  function showImportModal() {
    const dlg = modal(
      'Importer une configuration JSON',
      `<div class="stack">
        <p class="muted small">Le fichier est validé avant toute modification. Les secrets masqués (<code>${REDACTED}</code>) et les clés inconnues sont ignorés automatiquement.</p>
        <label class="field"><span>Fichier JSON</span><input type="file" accept=".json,application/json" data-imp-file></label>
        <label class="field"><span>Ou colle le contenu JSON</span><textarea rows="5" data-imp-text placeholder='{"values": { ... }}'></textarea></label>
        <div data-imp-report></div>
        <div class="form-actions">
          <button type="button" class="btn btn-ghost" data-imp-check>Valider</button>
          <button type="button" class="btn btn-lamp" data-imp-apply disabled>Importer et publier</button>
        </div>
      </div>`
    );
    let parsedPayload = null;
    const fileInput = $('[data-imp-file]', dlg);
    const textInput = $('[data-imp-text]', dlg);
    const reportBox = $('[data-imp-report]', dlg);
    const applyBtn = $('[data-imp-apply]', dlg);

    fileInput.addEventListener('change', async () => {
      const f = fileInput.files?.[0];
      if (!f) return;
      textInput.value = await f.text();
      applyBtn.disabled = true;
      reportBox.innerHTML = '';
    });

    const validate = async () => {
      applyBtn.disabled = true;
      let raw;
      try {
        raw = JSON.parse(textInput.value);
      } catch {
        reportBox.innerHTML = '<p class="warn-line">JSON invalide : vérifie la syntaxe du fichier.</p>';
        return;
      }
      try {
        const res = await api.post('/admin/config/import', { payload: raw, dryRun: true });
        if (!res.ok) {
          reportBox.innerHTML = `<div class="warn-line"><b>Erreurs de validation :</b><ul>${res.errors.map((e) => `<li>${e.key === '*' ? '' : `${esc(labelOf(e.key))} : `}${esc(e.error)}</li>`).join('')}</ul></div>`;
          return;
        }
        parsedPayload = raw;
        reportBox.innerHTML = `<p class="ok-line">Validation réussie : <b>${res.changes.length}</b> changement(s) prêt(s) à appliquer${res.ignored.length ? `, ${res.ignored.length} clé(s) ignorée(s) (masquées ou inconnues)` : ''}.</p>`;
        applyBtn.disabled = res.changes.length === 0;
      } catch (err) {
        reportBox.innerHTML = `<p class="warn-line">${esc(err.message)}</p>`;
      }
    };

    $('[data-imp-check]', dlg).addEventListener('click', validate);
    applyBtn.addEventListener('click', async () => {
      if (!parsedPayload) return;
      applyBtn.disabled = true;
      try {
        const res = await api.post('/admin/config/import', { payload: parsedPayload, dryRun: false });
        saved = deepClone(res.values);
        draft = deepClone(res.values);
        secretEdits.clear();
        audit = res.audit || audit;
        payload.version = res.version;
        setPreviewConfig(null);
        setRuntimeConfig(res.publicConfig, res.version);
        toast(`${res.updated} paramètre(s) importé(s).`, { kind: 'ok' });
        dlg.close();
        onSaved?.(res);
        render();
      } catch (err) {
        toastError(err);
        applyBtn.disabled = false;
      }
    });
  }

  function bindEvents() {
    for (const btn of $$('[data-guide-action]', container)) {
      btn.addEventListener('click', async () => {
        const dom = schema.domains.find((d) => d.id === btn.dataset.guideAction);
        const action = dom?.guide?.action;
        const out = $(`[data-guide-result="${dom.id}"]`, container);
        const prefix = action.needsSaved;
        const pending = prefix && schema.fields.some((f) => f.key.startsWith(prefix) && isDirty(f));
        if (pending) {
          out.className = 'small warn-line';
          out.textContent = 'Enregistre d’abord tes modifications (barre du bas) : l’essai utilise la configuration enregistrée.';
          return;
        }
        btn.disabled = true;
        out.className = 'small muted';
        out.textContent = 'Envoi en cours…';
        try {
          const res = await api.post(action.endpoint, {});
          out.className = 'small ok-line';
          out.textContent = `Message envoyé à ${res.to}. Vérifie ta boîte de réception (et les indésirables).${res.enabled === false ? ' Attention : « Envoyer des e-mails » est encore désactivé.' : ''}${res.publicUrl === false ? ' Pour les notifications, renseigne aussi l’adresse publique de l’application.' : ''}`;
        } catch (err) {
          out.className = 'small warn-line';
          out.textContent = err.message;
        } finally {
          btn.disabled = false;
        }
      });
    }

    $('[data-cfg-search]', container)?.addEventListener('input', (e) => {
      search = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const input = $('[data-cfg-search]', container);
      if (input) {
        input.focus();
        input.setSelectionRange(pos, pos);
      }
    });

    $('[data-cfg-only-mod]', container)?.addEventListener('change', (e) => {
      onlyModified = e.target.checked;
      render();
    });

    $('[data-cfg-preview]', container)?.addEventListener('change', (e) => {
      previewOn = e.target.checked;
      syncPreview();
      e.target.closest('.cfg-preview-pill')?.classList.toggle('on', previewOn);
      updateStatusBar();
      if (previewOn) toast('Mode prévisualisation actif : tes brouillons s’appliquent uniquement à ton écran.');
    });

    for (const tab of $$('[data-domain]', container)) {
      tab.addEventListener('click', () => {
        activeDomain = tab.dataset.domain;
        render();
      });
    }

    $('[data-cfg-expand]', container)?.addEventListener('click', () => {
      expandedDomains = new Set(schema.domains.map((d) => d.id));
      render();
    });
    $('[data-cfg-collapse]', container)?.addEventListener('click', () => {
      expandedDomains.clear();
      render();
    });

    for (const btn of $$('[data-cfg-reset]', container)) {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        resetDomain(btn.dataset.cfgReset);
      });
    }

    for (const det of $$('.cfg-section', container)) {
      det.addEventListener('toggle', () => {
        if (det.open) expandedDomains.add(det.dataset.section);
        else expandedDomains.delete(det.dataset.section);
      });
    }

    $('[data-cfg-export]', container)?.addEventListener('click', doExport);
    $('[data-cfg-import]', container)?.addEventListener('click', showImportModal);
    $('[data-cfg-history]', container)?.addEventListener('click', showHistoryModal);
    $('[data-cfg-save]', container)?.addEventListener('click', saveChanges);
    $('[data-cfg-diff]', container)?.addEventListener('click', showDiffModal);
    $('[data-cfg-discard]', container)?.addEventListener('click', () => {
      draft = deepClone(saved);
      secretEdits.clear();
      previewOn = false;
      setPreviewConfig(null);
      render();
      toast('Modifications annulées.');
    });

    // Inputs liés aux champs standards
    for (const el of $$('[data-key]', container)) {
      const key = el.dataset.key;
      const def = fieldByKey.get(key);
      if (!def) continue;
      const event = def.type === 'boolean' || def.type === 'select' ? 'change' : 'input';
      el.addEventListener(event, () => {
        if (def.type === 'boolean') {
          draft[key] = el.checked;
          const lbl = el.closest('.cfg-switch')?.querySelector('.cfg-switch-label');
          if (lbl) lbl.textContent = el.checked ? 'Activé' : 'Désactivé';
        } else if (def.type === 'range') {
          draft[key] = Number(el.value);
          const num = $(`[data-key-num="${CSS.escape(key)}"]`, container);
          if (num) num.value = String(el.value);
        } else if (def.type === 'number') {
          draft[key] = el.value === '' ? '' : Number(el.value);
        } else if (def.type === 'color') {
          draft[key] = el.value;
          const hex = $(`[data-key-hex="${CSS.escape(key)}"]`, container);
          if (hex) hex.value = el.value;
        } else {
          draft[key] = el.value;
        }
        refreshRow(key);
      });
    }

    for (const el of $$('[data-key-hex]', container)) {
      const key = el.dataset.keyHex;
      el.addEventListener('input', () => {
        draft[key] = el.value;
        if (COLOR_RE.test(el.value)) {
          const picker = $(`[data-key="${CSS.escape(key)}"]`, container);
          if (picker) picker.value = el.value;
        }
        refreshRow(key);
      });
    }

    for (const el of $$('[data-key-num]', container)) {
      const key = el.dataset.keyNum;
      el.addEventListener('input', () => {
        draft[key] = el.value === '' ? '' : Number(el.value);
        const range = $(`[data-key="${CSS.escape(key)}"]`, container);
        if (range && el.value !== '' && Number.isFinite(Number(el.value))) range.value = String(el.value);
        refreshRow(key);
      });
    }

    for (const el of $$('[data-key-secret]', container)) {
      const key = el.dataset.keySecret;
      el.addEventListener('input', () => {
        if (el.value === '') secretEdits.delete(key);
        else secretEdits.set(key, el.value);
        syncSecretControl(key);
        refreshRow(key);
      });
    }

    for (const btn of $$('[data-clear-secret]', container)) {
      btn.addEventListener('click', () => {
        const key = btn.dataset.clearSecret;
        const keep = secretEdits.get(key) === '';
        if (keep) secretEdits.delete(key);
        else secretEdits.set(key, '');
        const input = $(`[data-key-secret="${CSS.escape(key)}"]`, container);
        if (input) input.value = '';
        syncSecretControl(key);
        refreshRow(key);
        toast(keep ? 'Le secret sera conservé.' : 'Le secret sera effacé à l’enregistrement.');
      });
    }

    for (const btn of $$('[data-list-add]', container)) {
      const key = btn.dataset.listAdd;
      const addItem = () => {
        const input = $(`[data-list-input="${CSS.escape(key)}"]`, container);
        const v = (input?.value || '').trim();
        if (!v) return;
        const arr = Array.isArray(draft[key]) ? [...draft[key]] : [];
        if (!arr.some((x) => x.toLowerCase() === v.toLowerCase())) arr.push(v);
        draft[key] = arr;
        render();
        $(`[data-list-input="${CSS.escape(key)}"]`, container)?.focus();
      };
      btn.addEventListener('click', addItem);
      $(`[data-list-input="${CSS.escape(key)}"]`, container)?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          addItem();
        }
      });
    }

    for (const btn of $$('[data-list-rm]', container)) {
      btn.addEventListener('click', () => {
        const key = btn.dataset.listRm;
        const idx = Number(btn.dataset.idx);
        const arr = Array.isArray(draft[key]) ? [...draft[key]] : [];
        arr.splice(idx, 1);
        draft[key] = arr;
        render();
      });
    }
  }

  render();
  return () => {
    // Quitter la vue coupe proprement la prévisualisation non publiée.
    setPreviewConfig(null);
  };
}
