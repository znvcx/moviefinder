// Fiche d'un titre : un panneau plein écran par-dessus la vue en cours (qui reste en place dessous).
import { api } from '../api.js';
import { state, markFor } from '../state.js';
import { esc, img, icon, $, genre, country, runtime, vote, nf, years } from '../ui.js';
import { safeUrl } from '../config.js';
import { marks, row, bindRows, openTrailer, ambient, poster, openShare, openListPicker } from '../components.js';
import { startSearch } from './home.js';
import { extras, bindExtras, warnings } from '../title-extras.js';

import { bindRating, saveRating, titleRating } from '../rate.js';

export async function render(root, media, id) {
  root.classList.add('title-page');
  root.innerHTML = `<div class="title-nav"><a class="btn btn-ghost" href="#/">Accueil</a></div>
    <article aria-busy="true"><p class="sr" role="status">Chargement de la fiche?</p><div class="title-skeleton"></div></article>`;
  if (history.state?.fromApp) {
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'btn btn-ghost';
    back.textContent = 'Retour';
    back.addEventListener('click', () => history.back());
    $('.title-nav', root).replaceChildren(back);
  }
  const body = $('article', root);
  let d;
  try {
    d = await api.get(`/title/${media}/${id}`);
  } catch (err) {
    body.removeAttribute('aria-busy');
    body.innerHTML = `<div class="empty"><h1>Fiche indisponible</h1><p>${esc(err.message)}</p></div>`;
    return;
  }
  if (!root.isConnected) return;
  body.removeAttribute('aria-busy');
  document.title = `${d.title}${d.year ? ` (${d.year})` : ''} | ${state.about.name}`;
  return paint(body, d);
}

function paint(body, d) {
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
    <div class="title-grid">
      <div class="title-main">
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
      <aside class="title-side">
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
                (safeUrl(prov.link) ? `<p class="small muted">Données JustWatch, via TMDB. <a href="${esc(safeUrl(prov.link))}" target="_blank" rel="noopener noreferrer">Toutes les offres ${icon('external')}</a></p>` : '')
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
    <div class="title-cta">
      <button type="button" class="btn btn-ghost" data-like-this>${icon('search')}<span>Trouver des titres comme celui-ci</span></button>
    </div>`;

  if (d.backdrop) ambient(d.backdrop);
  const unbindRating = bindRating($('.rate', body), (note) => saveRating(d, note), markFor(d)?.rating, { sync: true });
  bindRows(body);
  bindExtras(body, d);
  body.addEventListener('click', (e) => {
    if (e.target.closest('[data-trailer]')) openTrailer(d.trailer, d.title);
    const th = e.target.closest('[data-theme]');
    if (th) startSearch({ mode: 'new', media: d.media, prompt: `Des ${d.media === 'tv' ? 'séries' : 'films'} sur le thème « ${th.dataset.theme} », dans l'esprit de ${d.title} (${d.year})` });
    const shareBtn = e.target.closest('[data-share]');
    if (shareBtn) openShare('title', d.ref, { trigger: shareBtn });
    if (e.target.closest('[data-lists]'))
      openListPicker(d, d.lists, {
        onChange: (lists) => {
          const n = lists.filter((l) => l.has).length;
          $('[data-lists] span', body).innerHTML = `Listes${n ? ` <small>(${n})</small>` : ''}`;
        },
      });
    if (e.target.closest('[data-like-this]')) startSearch({ mode: 'new', media: 'any', prompt: `Des titres comme ${d.title} (${d.year}) : même atmosphère et même genre d'histoire, mais pas des suites ni des copies` });
  });
  return unbindRating;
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
