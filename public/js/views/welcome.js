// Premiers pas : on note les titres déjà vus dans une grille d'affiches connues.
import { api } from '../api.js';
import { state, markFor } from '../state.js';
import { esc, img, icon, $, years, debounce, toastError } from '../ui.js';
import { openRating, saveRating } from '../rate.js';
import { band, LOVED } from '../score.js';

const GOAL = 5;

export async function render(el) {
  const picks = new Map();
  const known = new Set();
  let page = 0;
  const first = (state.me?.user?.name || '').trim().split(/\s+/)[0];

  el.innerHTML = `<div class="page welcome">
    <header class="welcome-head">
      <h1 class="h-page">${first ? `${esc(first)}, qu'as-tu aimé ?` : "Qu'as-tu aimé ?"}</h1>
      <p class="lede">Choisis des films et séries que tu as vus, puis note-les de 0 à 10. Cinq titres suffisent pour commencer à personnaliser tes suggestions.</p>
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
        <a href="#/" class="btn btn-lamp" data-suggestions hidden>Voir mes suggestions</a>
      </div>
    </div>
  </div>`;

  const grid = $('.wl-grid', el);
  const status = $('[data-status]', el);
  const suggestions = $('[data-suggestions]', el);
  const later = $('[data-later]', el);

  const tile = (t) => {
    const note = markFor(t)?.rating;
    return `<li><button type="button" class="wl-tile" data-ref="${esc(t.ref)}" data-media="${t.media}" data-id="${t.id}" data-title="${esc(t.title)}" ${note == null ? '' : `data-r="${band(note)}" data-note="${note}"`} aria-haspopup="dialog" aria-label="${esc(`${t.title}, ${note == null ? years(t) : `${note} sur 10`}`)}">
      <img src="${img(t.poster, 'w342')}" alt="" loading="lazy" draggable="false">
      <span class="wl-badge">${note == null ? '' : `${note}/10`}</span>
      <span class="wl-cap"><b>${esc(t.title)}</b><small>${esc(years(t))}${t.media === 'tv' ? ', série' : ''}</small></span>
    </button></li>`;
  };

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
    const loved = [...picks.values()].filter((r) => r >= LOVED).length;
    el.querySelectorAll('.welcome-dots i').forEach((d, i) => d.classList.toggle('on', i < n));
    status.textContent =
      n === 0 ? 'Aucun titre choisi pour le moment.' : n < GOAL ? `${n} titre${n > 1 ? 's' : ''}, encore ${GOAL - n} pour un bon départ.` : `${n} titres${loved ? `, dont ${loved} coup${loved > 1 ? 's' : ''} de cœur` : ''}. Parfait, continue si tu veux.`;
    suggestions.hidden = n === 0;
    later.hidden = n > 0;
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

  function chooseRating(btn) {
    const ref = btn.dataset.ref;
    const item = { ref, media: btn.dataset.media, id: btn.dataset.id };
    const value = markFor({ ref, mark: { rating: btn.dataset.note == null ? null : Number(btn.dataset.note) } })?.rating ?? null;
    openRating(btn.dataset.title, value, async (note) => {
      await saveRating(item, note);
      if (note == null) {
        picks.delete(ref);
        delete btn.dataset.r;
      } else {
        picks.set(ref, note);
        btn.dataset.r = band(note);
      }
      $('.wl-badge', btn).textContent = note == null ? '' : `${note}/10`;
      btn.setAttribute('aria-label', note == null ? btn.dataset.title : `${btn.dataset.title}, ${note} sur 10`);
      refresh();
    }, () => btn);
  }

  grid.addEventListener('click', (e) => {
    const b = e.target.closest('.wl-tile');
    if (b) chooseRating(b);
  });
  $('[data-more]', el).addEventListener('click', more);

  // Recherche : le titre trouvé rejoint la grille en tête.
  const input = $('.welcome-search input', el);
  const found = $('.welcome-found', el);
  let results = [];
  let reqId = 0;
  const search = debounce(async () => {
    const qv = input.value.trim();
    if (qv.length < 2) {
      found.hidden = true;
      return;
    }
    const id = reqId;
    try {
      const next = (await api.get(`/quick?q=${encodeURIComponent(qv)}`)).results.filter((r) => r.media !== 'person' && r.poster);
      if (id !== reqId) return;
      results = next;
      found.innerHTML = results.length
        ? results
            .slice(0, 6)
            .map((r, i) => `<button type="button" role="option" data-i="${i}"><img src="${img(r.poster, 'w92')}" alt=""><span><b>${esc(r.title)}</b><small>${esc(years(r))}${r.media === 'tv' ? ', série' : ', film'}</small></span></button>`)
            .join('')
        : '<p class="muted small">Aucun titre trouvé.</p>';
      found.hidden = false;
    } catch {
      if (id === reqId) found.hidden = true;
    }
  }, 250);
  input.addEventListener('input', () => {
    reqId++;
    if (input.value.trim().length < 2) found.hidden = true;
    search();
  });
  found.addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]');
    if (!b) return;
    const t = results[Number(b.dataset.i)];
    reqId++;
    input.value = '';
    found.hidden = true;
    const existing = grid.querySelector(`.wl-tile[data-ref="${CSS.escape(t.ref)}"]`);
    if (existing) {
      existing.scrollIntoView({ block: 'center', behavior: 'smooth' });
      chooseRating(existing);
      return;
    }
    known.add(t.ref);
    grid.insertAdjacentHTML('afterbegin', tile(t));
    fit();
    chooseRating(grid.querySelector('.wl-tile'));
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') found.hidden = true;
  });

  refresh();
  await more();
}
