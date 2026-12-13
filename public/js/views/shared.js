// Page partagée : une recherche, une liste ou une fiche, lisible sans compte (lecture seule).
import { api } from '../api.js';
import { state } from '../state.js';
import { esc, img, $, genre, country, runtime, years, wordmark, vote } from '../ui.js';
import { ambient } from '../components.js';

const KIND = { search: 'une recherche', list: 'une liste', title: 'un titre' };

function card(it, { big = false } = {}) {
  const meta = [it.media === 'tv' ? 'Série' : 'Film', years(it), it.media === 'tv' ? (it.seasons ? `${it.seasons} saison${it.seasons > 1 ? 's' : ''}` : '') : runtime(it.runtime), it.countries.map(country).join(', '), it.genres.slice(0, 2).map(genre).join(', ')].filter(Boolean);
  const credits = [it.directors.length ? `${it.media === 'tv' ? 'Créée par' : 'De'} ${it.directors.join(', ')}` : '', it.cast.length ? `avec ${it.cast.slice(0, 3).join(', ')}` : ''].filter(Boolean).join(' ');
  const link = state.me ? `#/t/${it.media}/${it.id}` : `https://www.themoviedb.org/${it.media}/${it.id}`;
  return `<article class="shared-card${big ? ' big' : ''}" data-backdrop="${esc(it.backdrop || '')}">
    <a class="shared-poster" href="${esc(link)}" ${state.me ? '' : 'target="_blank" rel="noopener noreferrer"'}>${it.poster ? `<img src="${img(it.poster, big ? 'w500' : 'w342')}" alt="Affiche de ${esc(it.title)}" loading="lazy">` : `<span class="poster-empty">${esc(it.title)}</span>`}</a>
    <div class="shared-text">
      ${it.hook ? `<p class="pick-hook">${esc(it.hook)}</p>` : ''}
      <h2 class="shared-title">${esc(it.title)}</h2>
      ${it.originalTitle && it.originalTitle !== it.title ? `<p class="pick-original">${esc(it.originalTitle)}</p>` : ''}
      <p class="meta">${meta.map((m) => `<span>${esc(m)}</span>`).join('')}${it.votes > 30 ? `<span class="score">${vote(it.vote)}</span>` : ''}</p>
      ${it.pitch ? `<p class="pick-pitch">${esc(it.pitch)}</p>` : it.overview ? `<p class="shared-overview">${esc(it.overview)}</p>` : ''}
      ${credits ? `<p class="pick-credits">${esc(credits)}</p>` : ''}
    </div>
  </article>`;
}

export async function render(root, token) {
  root.innerHTML = `<div class="shared"><header class="shared-top"><a class="brand" href="#/">${wordmark(state.about?.name || 'MovieFinder')}</a></header><main class="shared-main" aria-busy="true"></main></div>`;
  const main = $('.shared-main', root);
  if (!state.about) state.about = await api.get('/about').catch(() => null);
  let d;
  try {
    d = await api.get(`/shared/${encodeURIComponent(token)}`);
  } catch (err) {
    main.removeAttribute('aria-busy');
    main.innerHTML = `<div class="empty"><h1>Lien introuvable</h1><p>${esc(err.message)}</p><a class="btn btn-lamp" href="#/">Découvrir MovieFinder</a></div>`;
    return;
  }
  main.removeAttribute('aria-busy');
  const intro = d.kind === 'search' ? 'cherchait' : d.kind === 'list' ? 'te partage sa liste' : 'te recommande';
  main.innerHTML = `
    <section class="shared-head">
      <p class="shared-who">${esc(d.owner)} ${intro}</p>
      <h1 class="shared-h">${d.kind === 'search' ? `<q>${esc(d.title)}</q>` : esc(d.title)}</h1>
      ${d.summary ? `<p class="res-summary">${esc(d.summary)}</p>` : ''}
      ${d.chips?.length ? `<ul class="chips">${d.chips.map((c) => `<li class="chip chip-static chip-${esc(c.kind)}">${esc(c.label)}</li>`).join('')}</ul>` : ''}
      ${d.intro ? `<p class="res-intro">${esc(d.intro)}</p>` : ''}
    </section>
    ${d.items.length ? `<div class="shared-list">${d.items.map((it) => card(it, { big: d.kind === 'title' })).join('')}</div>` : `<p class="empty-inline">Rien dans ${KIND[d.kind]} pour le moment.</p>`}
    <aside class="shared-cta">
      ${
        state.me
          ? `<a class="btn btn-lamp" href="#/">Revenir à MovieFinder</a>`
          : `<p>Décris le film ou la série que tu as envie de voir : MovieFinder trouve les titres qui y correspondent, d'après tes goûts.</p><a class="btn btn-lamp" href="#/">${state.about?.registration ? 'Créer un compte ou se connecter' : 'Se connecter'}</a>`
      }
    </aside>
    <footer class="foot"><span class="foot-tmdb">TMDB</span><p>Les données et images des films proviennent de TMDB. Ce produit utilise l'API de TMDB mais n'est ni approuvé ni certifié par TMDB.</p><p><a href="#/a-propos">À propos</a></p></footer>`;
  const first = d.items.find((i) => i.backdrop);
  if (first) ambient(first.backdrop);
  return () => ambient(null);
}
