// Fiche d'un titre : un panneau plein écran par-dessus la vue en cours (qui reste en place dessous).
import { api } from '../api.js';
import { state, go, markFor } from '../state.js';
import { esc, img, icon, $, genre, country, runtime, vote, nf, years } from '../ui.js';
import { marks, row, bindRows, openTrailer, ambient, poster, openShare, openListPicker } from '../components.js';
import { startSearch } from './home.js';
import { extras, bindExtras, warnings } from '../title-extras.js';

import { bindRating, saveRating, titleRating } from '../rate.js';

let current = null;
let unbindRating;
// Pendant que la fiche est ouverte, le reste de la page est hors d'atteinte (clavier, lecteurs d'écran).
const setInert = (on) => document.querySelectorAll('#view, .top, .mobile-nav, .foot').forEach((el) => (el.inert = on));
let lastFocus = null;
let canBack = false;

export function close() {
  const sheet = document.getElementById('sheet');
  if (!sheet || !current) return;
  current = null;
  unbindRating?.();
  sheet.classList.remove('open');
  document.body.classList.remove('sheet-open');
  setInert(false);
  setTimeout(() => {
    if (!current) sheet.innerHTML = '';
  }, 260);
  lastFocus?.focus?.({ preventScroll: true });
}

// Au doigt : tirer la fiche vers le bas, depuis le haut de la page, la ferme.
function pullToClose(panel) {
  const body = $('.sheet-body', panel);
  let y0 = null;
  let x0 = 0;
  let dy = 0;
  panel.addEventListener('touchstart', (e) => {
    y0 = body.scrollTop <= 0 && e.touches.length === 1 && !e.target.closest('.rate') ? e.touches[0].clientY : null;
    x0 = e.touches[0].clientX;
    dy = 0;
  }, { passive: true });
  panel.addEventListener('touchmove', (e) => {
    if (y0 === null) return;
    const t = e.touches[0];
    dy = t.clientY - y0;
    if (dy <= 0 || Math.abs(t.clientX - x0) > dy) {
      if (dy < 0 || Math.abs(t.clientX - x0) > 12) y0 = null;
      panel.style.transform = '';
      dy = 0;
      return;
    }
    panel.style.transition = 'none';
    panel.style.transform = `translateY(${Math.round(dy * 0.55)}px)`;
  }, { passive: true });
  panel.addEventListener('touchend', () => {
    panel.style.transition = '';
    panel.style.transform = '';
    if (y0 !== null && dy > 120) leave();
    y0 = null;
    dy = 0;
  });
}

function leave() {
  if (canBack) history.back();
  else go('#/');
}

export async function open(sheet, media, id, { canGoBack = false } = {}) {
  const key = `${media}:${id}`;
  if (current === key) return;
  if (!current) lastFocus = document.activeElement;
  canBack = canGoBack;
  current = key;
  unbindRating?.();
  document.body.classList.add('sheet-open');
  setInert(true);
  sheet.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="Fiche du titre">
      <button type="button" class="icon-btn sheet-close" aria-label="Fermer la fiche">${icon('x')}</button>
      <div class="sheet-body" aria-busy="true"><div class="sheet-skeleton"></div></div>
    </div>`;
  requestAnimationFrame(() => sheet.classList.add('open'));
  $('.sheet-close', sheet).addEventListener('click', leave);
  pullToClose($('.sheet', sheet));
  sheet.onkeydown = (e) => {
    if (e.key === 'Escape' && !document.querySelector('dialog[open]')) leave();
  };
  $('.sheet-close', sheet).focus();

  let d;
  try {
    d = await api.get(`/title/${media}/${id}`);
  } catch (err) {
    if (current !== key) return;
    $('.sheet-body', sheet).innerHTML = `<div class="empty"><h2>Fiche indisponible</h2><p>${esc(err.message)}</p></div>`;
    return;
  }
  if (current !== key) return;
  paint(sheet, d);
}

function paint(sheet, d) {
  const body = $('.sheet-body', sheet);
  body.removeAttribute('aria-busy');
  body.scrollTop = 0;
  const pitch = state.pitches.get(d.ref);
  const facts = [
    d.media === 'tv' ? 'Série' : 'Film',
    years(d),
    d.media === 'tv' ? [d.seasons && `${d.seasons} saison${d.seasons > 1 ? 's' : ''}`, d.episodes && `${d.episodes} épisodes`].filter(Boolean).join(', ') : runtime(d.runtime),
    d.certification,
    d.countries.slice(0, 3).map(country).join(', '),
  ].filter(Boolean);
  const directors = d.directors.map((p) => `<a href="#/p/${p.id}">${esc(p.name)}</a>`).join(', ');
  const prov = d.providers;
  const mine = new Set(state.me?.user.providers || []);
  const provGroups = prov
    ? [
        ['Abonnement', prov.stream],
        ['Gratuit', prov.free],
        ['Location', prov.rent],
        ['Achat', prov.buy],
      ].filter(([, l]) => l?.length)
    : [];

  body.innerHTML = `
    <section class="hero">
      <div class="hero-art" aria-hidden="true">${d.backdrop ? `<img src="${img(d.backdrop, 'w1280')}" alt="">` : ''}</div>
      <div class="hero-inner">
        <div class="hero-poster">${d.poster ? `<img src="${img(d.poster, 'w500')}" alt="Affiche de ${esc(d.title)}">` : ''}</div>
        <div class="hero-text">
          <div class="hero-head">
          ${d.logo ? `<h1 class="hero-logo"><img src="${img(d.logo, 'w500')}" alt="${esc(d.title)}"></h1>` : `<h1 class="hero-title">${esc(d.title)}</h1>`}
          ${d.originalTitle && d.originalTitle !== d.title ? `<p class="hero-original">${esc(d.originalTitle)}</p>` : ''}
          <p class="meta">${facts.map((f) => `<span>${esc(f)}</span>`).join('')}</p>
          <p class="hero-genres">${d.genres.map((g) => `<span class="chip chip-static">${esc(genre(g))}</span>`).join('')}</p>
          </div>
          ${d.tagline ? `<p class="hero-tagline">${esc(d.tagline)}</p>` : ''}
          <div class="hero-actions">
            ${d.trailer ? `<button type="button" class="btn btn-lamp" data-trailer>${icon('play')}<span>Bande-annonce</span></button>` : ''}
            ${marks(d, { set: ['watchlist', 'seen'], variant: 'full' })}
            <button type="button" class="mark" data-lists aria-haspopup="dialog">${icon('listadd')}<span>Listes${d.lists.some((l) => l.has) ? ` <small>(${d.lists.filter((l) => l.has).length})</small>` : ''}</span></button>
            <button type="button" class="mark" data-share aria-haspopup="dialog">${icon('share')}<span>Partager</span></button>
          </div>
          <div class="hero-rate">
            ${titleRating(d)}
          </div>
        </div>
      </div>
    </section>
    <div class="sheet-grid">
      <div class="sheet-main">
        ${pitch?.pitch ? `<aside class="why"><p class="why-label">Pourquoi pour toi${pitch.score ? ` <span>${pitch.score} %</span>` : ''}</p><p>${esc(pitch.pitch)}</p></aside>` : ''}
        ${warnings(d)}
        ${extras(d)}
        <h2 class="sr">Résumé</h2>
        <p class="overview">${esc(d.overview || "Pas de résumé disponible pour ce titre.")}</p>
        ${directors ? `<p class="credit-line">${d.media === 'tv' ? 'Créée par' : 'Réalisation'} ${directors}</p>` : ''}
        ${
          d.keywords.length
            ? `<div class="themes"><h2 class="h-small">Thèmes</h2><p>${d.keywords
                .slice(0, 12)
                .map((k) => `<button type="button" class="chip" data-theme="${esc(k)}">${esc(k)}</button>`)
                .join('')}</p></div>`
            : ''
        }
      </div>
      <aside class="sheet-side">
        <dl class="facts">
          ${d.votes > 0 ? `<div><dt>Note TMDB</dt><dd><b>${vote(d.vote)}</b>/10 <small>${nf(d.votes)} votes</small></dd></div>` : ''}
          ${d.affinity !== null && d.affinity !== undefined ? `<div><dt>Accord avec tes goûts</dt><dd>${affinityText(d.affinity)}</dd></div>` : ''}
          ${d.status ? `<div><dt>Statut</dt><dd>${esc(statusFr(d.status, d.media))}</dd></div>` : ''}
          ${d.networks.length ? `<div><dt>Diffusion</dt><dd>${esc(d.networks.join(', '))}</dd></div>` : d.companies.length ? `<div><dt>Production</dt><dd>${esc(d.companies.join(', '))}</dd></div>` : ''}
        </dl>
        <div class="where">
          <h2 class="h-small">Où le regarder ${state.me?.user.region ? `<small>(${esc(country(state.me.user.region))})</small>` : ''}</h2>
          ${
            provGroups.length
              ? (d.onMine?.length ? `<p class="prov-mine">${icon('check')} Inclus dans ${d.onMine.length > 1 ? 'tes abonnements' : 'ton abonnement'}</p>` : '') +
                provGroups.map(([label, l]) => `<div class="prov"><span>${label}</span><ul>${l.map((p) => `<li title="${esc(p.name)}${mine.has(p.id) ? ' (ton abonnement)' : ''}" class="${mine.has(p.id) ? 'mine' : ''}">${p.logo ? `<img src="${img(p.logo, 'w92')}" alt="${esc(p.name)}" loading="lazy">` : esc(p.name)}</li>`).join('')}</ul></div>`).join('') +
                (prov.link ? `<p class="small muted">Données JustWatch, via TMDB. <a href="${esc(prov.link)}" target="_blank" rel="noopener noreferrer">Toutes les offres ${icon('external')}</a></p>` : '')
              : '<p class="small muted">Aucune offre connue dans ton pays pour le moment.</p>'
          }
        </div>
        <p class="links">
          ${d.imdb && /^tt\d+$/.test(d.imdb) ? `<a href="https://www.imdb.com/title/${d.imdb}/" target="_blank" rel="noopener noreferrer">IMDb ${icon('external')}</a>` : ''}
          <a href="https://www.themoviedb.org/${d.media}/${d.id}" target="_blank" rel="noopener noreferrer">TMDB ${icon('external')}</a>
        </p>
      </aside>
    </div>
    ${
      d.cast.length
        ? `<section class="cast"><h2 class="h-small">Distribution</h2><ul class="cast-track">${d.cast
            .map(
              (p) => `<li><a href="#/p/${p.id}">${p.profile ? `<img src="${img(p.profile, 'w185')}" alt="" loading="lazy">` : `<span class="cast-ph">${esc(p.name.charAt(0))}</span>`}<b>${esc(p.name)}</b><small>${esc(p.character)}</small></a></li>`
            )
            .join('')}</ul></section>`
        : ''
    }
    ${saga(d)}
    ${row({ id: 'recs', title: 'Dans la même veine', items: d.recommendations })}
    <div class="sheet-cta">
      <button type="button" class="btn btn-ghost" data-like-this>${icon('search')}<span>Trouver des titres comme celui-ci</span></button>
    </div>`;

  if (d.backdrop) ambient(d.backdrop);
  unbindRating = bindRating($('.rate', body), (note) => saveRating(d, note), markFor(d)?.rating, { sync: true });
  bindRows(body);
  bindExtras(body, d);
  body.addEventListener('click', (e) => {
    if (e.target.closest('[data-trailer]')) openTrailer(d.trailer, d.title);
    const th = e.target.closest('[data-theme]');
    if (th) startSearch({ mode: 'new', media: d.media, prompt: `Des ${d.media === 'tv' ? 'séries' : 'films'} sur le thème « ${th.dataset.theme} », dans l'esprit de ${d.title} (${d.year})` });
    if (e.target.closest('[data-share]')) openShare('title', d.ref);
    if (e.target.closest('[data-lists]'))
      openListPicker(d, d.lists, {
        onChange: (lists) => {
          const n = lists.filter((l) => l.has).length;
          $('[data-lists] span', body).innerHTML = `Listes${n ? ` <small>(${n})</small>` : ''}`;
        },
      });
    if (e.target.closest('[data-like-this]')) startSearch({ mode: 'new', media: 'any', prompt: `Des titres comme ${d.title} (${d.year}) : même atmosphère et même genre d'histoire, mais pas des suites ni des copies` });
  });
}

/** Les volets d'une saga, dans l'ordre, avec celui de la fiche repéré et ce que la personne en a vu. */
function saga(d) {
  if (!d.saga) return '';
  const seen = d.saga.parts.filter((p) => p.mark?.seen).length;
  return `<section class="row saga" data-row="saga">
    <header class="row-head"><h2>${esc(d.saga.name)}</h2><p>${d.saga.parts.length} volets${seen ? `, tu en as vu ${seen}` : ''}</p></header>
    <ol class="row-track saga-track">${d.saga.parts.map((p, i) => `<li class="${p.id === d.id ? 'here' : ''}"><span class="saga-n">${i + 1}</span>${poster(p)}${p.id === d.id ? '<span class="saga-here">Tu es ici</span>' : ''}</li>`).join('')}</ol>
  </section>`;
}

function affinityText(a) {
  if (a >= 45) return 'Très fort';
  if (a >= 20) return 'Bon';
  if (a > -10) return 'Neutre';
  if (a > -35) return 'Plutôt faible';
  return 'Faible';
}

function statusFr(s, media) {
  const map = {
    'Returning Series': 'Toujours en cours',
    Ended: 'Terminée',
    Canceled: 'Annulée',
    'In Production': 'En production',
    Planned: 'Annoncée',
    Released: 'Sorti',
    'Post Production': 'En post-production',
    Rumored: 'Rumeur',
  };
  return map[s] || (media === 'tv' ? s : s);
}
