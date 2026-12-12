import { api } from '../api.js';
import { esc, img, $ } from '../ui.js';
import { poster, ambient } from '../components.js';
import { startSearch } from './home.js';

export async function render(el, id) {
  el.innerHTML = '<div class="page"><div class="res-loading" aria-busy="true"></div></div>';
  const p = await api.get(`/person/${id}`);
  const age = p.birthday ? lifespan(p.birthday, p.deathday) : '';
  const bio = p.biography || '';
  const directed = p.dept === 'Directing';
  el.innerHTML = `<div class="page person">
    <header class="person-head">
      ${p.profile ? `<img class="person-photo" src="${img(p.profile, 'h632')}" alt="">` : ''}
      <div>
        <h1>${esc(p.name)}</h1>
        <p class="meta">${[directed ? 'Réalisation' : p.dept === 'Acting' ? 'Interprétation' : p.dept, age, p.place].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join('')}</p>
        ${bio ? `<div class="person-bio${bio.length > 600 ? ' clamp' : ''}"><p>${esc(bio).replace(/\n{2,}/g, '</p><p>')}</p></div>${bio.length > 600 ? '<button type="button" class="link" data-more>Lire la suite</button>' : ''}` : ''}
        <button type="button" class="btn btn-ghost" data-search>Chercher les meilleurs titres ${directed ? 'de' : 'avec'} ${esc(p.name)}</button>
      </div>
    </header>
    <h2 class="h-section">Filmographie</h2>
    <div class="grid">${p.works.map((w) => poster(w)).join('') || '<p class="muted">Aucun titre connu.</p>'}</div>
  </div>`;
  if (p.works[0]?.backdrop) ambient(p.works[0].backdrop);
  $('[data-more]', el)?.addEventListener('click', (e) => {
    $('.person-bio', el).classList.remove('clamp');
    e.target.remove();
  });
  $('[data-search]', el).addEventListener('click', () =>
    startSearch({ mode: 'new', media: 'any', prompt: `Les meilleurs titres ${directed ? 'réalisés par' : 'avec'} ${p.name}, ceux qui valent vraiment le détour` })
  );
}

function lifespan(birth, death) {
  const b = new Date(birth);
  const end = death ? new Date(death) : new Date();
  const years = Math.floor((end - b) / (365.25 * 86400000));
  return death ? `${b.getFullYear()}–${end.getFullYear()}` : `${years} ans`;
}
