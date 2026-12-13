// Premiers pas : on touche les titres vus et aimés dans une grille d'affiches connues.
// Un toucher = aimé, un deuxième = coup de cœur, un troisième = on retire.
import { api } from '../api.js';
import { state, go } from '../state.js';
import { esc, img, icon, $, years, debounce, toast, toastError } from '../ui.js';

const GOAL = 5;
const NEXT = { undefined: 1, 1: 2, 2: undefined };

export async function render(el) {
  const picks = new Map(); // ref → 1 (aimé) | 2 (coup de cœur)
  const known = new Set();
  let page = 0;
  let busy = false;
  const first = (state.me?.user?.name || '').trim().split(/\s+/)[0];

  el.innerHTML = `<div class="page welcome">
    <header class="welcome-head">
      <h1 class="h-page">${first ? `${esc(first)}, qu'as-tu aimé ?` : "Qu'as-tu aimé ?"}</h1>
      <p class="lede">Touche les films et séries que tu as vus et aimés. Touche une deuxième fois pour un coup de cœur. Cinq titres suffisent pour que tes premières suggestions visent juste.</p>
      <label class="welcome-search">${icon('search')}<input type="search" placeholder="Un autre titre en tête ? Cherche-le" autocomplete="off" aria-label="Chercher un film ou une série"><div class="welcome-found" role="listbox" hidden></div></label>
    </header>
    <ul class="wl-grid" aria-label="Titres à choisir"></ul>
    <div class="welcome-more"><button type="button" class="btn btn-ghost" data-more>${icon('refresh')}<span>Voir d'autres titres</span></button></div>
    <div class="welcome-bar" role="region" aria-label="Ta sélection">
      <div class="welcome-progress">
        <span class="welcome-dots" aria-hidden="true">${Array.from({ length: GOAL }, () => '<i></i>').join('')}</span>
        <span data-status aria-live="polite"></span>
      </div>
      <div class="welcome-actions">
        <a href="#/" class="link" data-later>Plus tard</a>
        <button type="button" class="btn btn-lamp" data-save disabled>Créer mon profil</button>
      </div>
    </div>
  </div>`;

  const grid = $('.wl-grid', el);
  const status = $('[data-status]', el);
  const save = $('[data-save]', el);

  const tile = (t, rating) => `<li><button type="button" class="wl-tile" data-ref="${esc(t.ref)}" ${rating ? `data-r="${rating}"` : ''} aria-pressed="${rating ? 'true' : 'false'}" aria-label="${esc(`${t.title}, ${years(t)}`)}">
      <img src="${img(t.poster, 'w342')}" alt="" loading="lazy" draggable="false">
      <span class="wl-badge" aria-hidden="true"><span class="wl-like">${icon('up')}</span><span class="wl-love">${icon('hearted')}</span></span>
      <span class="wl-cap"><b>${esc(t.title)}</b><small>${esc(years(t))}${t.media === 'tv' ? ', série' : ''}</small></span>
    </button></li>`;

  // Lignes pleines : les dernières affiches qui ne remplissent pas une rangée restent cachées
  // jusqu'au prochain chargement (sauf si elles sont choisies).
  function fit() {
    if (!grid.isConnected) return;
    const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length || 1;
    const items = [...grid.children];
    items.forEach((li) => (li.hidden = false));
    let extra = items.length > cols ? items.length % cols : 0;
    for (let i = items.length - 1; extra > 0 && i >= 0; i--, extra--) {
      if (picks.has(items[i].firstElementChild?.dataset.ref)) break;
      items[i].hidden = true;
    }
  }
  let lastWidth = 0;
  new ResizeObserver(([entry]) => {
    const w = Math.round(entry.contentRect.width);
    if (w !== lastWidth) (lastWidth = w), fit();
  }).observe(grid);

  function refresh() {
    const n = picks.size;
    const loved = [...picks.values()].filter((r) => r === 2).length;
    el.querySelectorAll('.welcome-dots i').forEach((d, i) => d.classList.toggle('on', i < n));
    status.textContent =
      n === 0 ? 'Aucun titre choisi pour le moment.' : n < GOAL ? `${n} titre${n > 1 ? 's' : ''}, encore ${GOAL - n} pour un bon départ.` : `${n} titres${loved ? `, dont ${loved} coup${loved > 1 ? 's' : ''} de cœur` : ''}. Parfait, continue si tu veux.`;
    save.disabled = n === 0 || busy;
    save.textContent = n ? `Créer mon profil (${n})` : 'Créer mon profil';
  }

  async function more() {
    const btn = $('[data-more]', el);
    btn.disabled = true;
    try {
      const { items, more: hasMore } = await api.get(`/welcome?page=${++page}`);
      const fresh = items.filter((t) => !known.has(t.ref));
      fresh.forEach((t) => known.add(t.ref));
      grid.insertAdjacentHTML('beforeend', fresh.map((t) => tile(t)).join(''));
      if (!grid.children.length) grid.outerHTML = '<p class="muted">Aucun titre à proposer pour le moment. Tu pourras donner ton avis depuis les fiches.</p>';
      btn.closest('.welcome-more').hidden = !hasMore;
      fit();
    } catch (err) {
      toastError(err);
    }
    btn.disabled = false;
  }

  function toggle(btn) {
    const ref = btn.dataset.ref;
    const next = NEXT[picks.get(ref)];
    if (next) picks.set(ref, next);
    else picks.delete(ref);
    if (next) btn.dataset.r = String(next);
    else delete btn.dataset.r;
    btn.setAttribute('aria-pressed', next ? 'true' : 'false');
    btn.classList.remove('pop');
    void btn.offsetWidth;
    if (next) btn.classList.add('pop');
    refresh();
  }

  grid.addEventListener('click', (e) => {
    const b = e.target.closest('.wl-tile');
    if (b) toggle(b);
  });
  $('[data-more]', el).addEventListener('click', more);

  // Recherche : le titre trouvé rejoint la grille en tête, déjà choisi.
  const input = $('.welcome-search input', el);
  const found = $('.welcome-found', el);
  let results = [];
  const search = debounce(async () => {
    const qv = input.value.trim();
    if (qv.length < 2) {
      found.hidden = true;
      return;
    }
    try {
      results = (await api.get(`/quick?q=${encodeURIComponent(qv)}`)).results.filter((r) => r.media !== 'person' && r.poster);
      found.innerHTML = results.length
        ? results
            .slice(0, 6)
            .map((r, i) => `<button type="button" role="option" data-i="${i}"><img src="${img(r.poster, 'w92')}" alt=""><span><b>${esc(r.title)}</b><small>${esc(years(r))}${r.media === 'tv' ? ', série' : ', film'}</small></span></button>`)
            .join('')
        : '<p class="muted small">Aucun titre trouvé.</p>';
      found.hidden = false;
    } catch {
      found.hidden = true;
    }
  }, 250);
  input.addEventListener('input', search);
  found.addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]');
    if (!b) return;
    const t = results[Number(b.dataset.i)];
    input.value = '';
    found.hidden = true;
    const existing = grid.querySelector(`.wl-tile[data-ref="${CSS.escape(t.ref)}"]`);
    if (existing) {
      if (!picks.has(t.ref)) toggle(existing);
      existing.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    known.add(t.ref);
    grid.insertAdjacentHTML('afterbegin', tile(t));
    toggle(grid.querySelector('.wl-tile'));
    fit();
    input.focus();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') found.hidden = true;
  });

  save.addEventListener('click', async () => {
    busy = true;
    refresh();
    save.textContent = 'Création…';
    const liked = [...picks].filter(([, r]) => r === 1).map(([ref]) => ref);
    const loved = [...picks].filter(([, r]) => r === 2).map(([ref]) => ref);
    try {
      const { saved, me } = await api.post('/welcome', { liked, loved });
      state.me = me;
      toast(`Profil créé à partir de ${saved} titre${saved > 1 ? 's' : ''}. Voici tes premières suggestions.`, { kind: 'ok' });
      go('#/');
    } catch (err) {
      busy = false;
      refresh();
      toastError(err);
    }
  });

  refresh();
  await more();
}
