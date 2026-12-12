import { api } from '../api.js';
import { state } from '../state.js';
import { esc, $, $$, country, toast, toastError } from '../ui.js';
import { poster } from '../components.js';

const TABS = [
  ['watchlist', 'À voir', 'Ta liste est vide. Ajoute des titres avec « À voir » depuis une recherche ou une fiche.'],
  ['seen', 'Vus', 'Aucun titre marqué comme vu pour le moment.'],
  ['loved', 'Adorés', 'Tes coups de cœur apparaîtront ici. Ce sont eux qui comptent le plus dans tes suggestions.'],
  ['liked', 'Aimés', 'Rien ici pour le moment.'],
  ['disliked', 'Pas aimés', "Les titres que tu n'as pas aimés ou que tu as écartés. Ils ne te seront plus proposés."],
  ['gouts', 'Mes goûts', ''],
];

export async function render(el, tab = 'watchlist') {
  if (!TABS.some(([k]) => k === tab)) tab = 'watchlist';
  el.innerHTML = `<div class="page">
    <h1 class="h-page">Ma liste</h1>
    <nav class="tabs tabs-page" aria-label="Listes">${TABS.map(([k, label]) => `<a href="#/liste/${k}" ${k === tab ? 'aria-current="page"' : ''}>${label}<span class="tab-count" data-count="${k}"></span></a>`).join('')}</nav>
    <div class="lib" aria-busy="true"></div>
  </div>`;
  const box = $('.lib', el);
  // Sur petit écran, l'onglet choisi peut être hors champ : on le ramène dans la vue.
  const cur = $('.tabs [aria-current]', el);
  if (cur) cur.parentElement.scrollLeft = cur.offsetLeft - 16;
  if (tab === 'gouts') return taste(box);

  const data = await api.get(`/library?list=${tab}`);
  for (const [k, n] of Object.entries(data.counts)) {
    const c = $(`[data-count="${k}"]`, el);
    if (c) c.textContent = n ? String(n) : '';
  }
  box.removeAttribute('aria-busy');
  const empty = TABS.find(([k]) => k === tab)[2];
  const paint = (filter) => {
    const items = data.items.filter((i) => filter === 'all' || i.media === filter);
    $('.grid', box).innerHTML = items.length ? items.map((i) => poster(i)).join('') : `<p class="empty-inline">${esc(empty)}</p>`;
  };
  box.innerHTML = `${data.items.length ? `<div class="seg seg-sm" role="radiogroup" aria-label="Filtrer">
      <label><input type="radio" name="f" value="all" checked><span>Tout</span></label>
      <label><input type="radio" name="f" value="movie"><span>Films</span></label>
      <label><input type="radio" name="f" value="tv"><span>Séries</span></label></div>` : ''}
    <div class="grid"></div>`;
  paint('all');
  $$('input[name=f]', box).forEach((r) => r.addEventListener('change', () => paint(r.value)));
  // Un titre retiré de la liste en cours disparaît de la grille.
  const onMark = (e) => {
    const { ref, mark } = e.detail;
    const still = { watchlist: mark?.watchlist, seen: mark?.seen, loved: mark?.rating === 2, liked: mark?.rating === 1, disliked: mark?.rating === -1 || mark?.hidden }[tab];
    if (!still) {
      data.items = data.items.filter((i) => i.ref !== ref);
      $(`.grid [data-ref="${CSS.escape(ref)}"]`, box)?.remove();
    }
  };
  window.addEventListener('mf:mark', onMark);
  return () => window.removeEventListener('mf:mark', onMark);
}

function bars(list, label = (x) => x.label) {
  if (!list.length) return '<p class="muted small">Pas encore assez d’avis.</p>';
  const max = Math.max(...list.map((x) => Math.abs(x.value)), 0.01);
  return `<ul class="bars">${list
    .map((x) => {
      const w = Math.round((Math.abs(x.value) / max) * 100);
      return `<li class="${x.value < 0 ? 'neg' : 'pos'}"><span class="bar-label">${esc(label(x))}</span><span class="bar"><span style="width:${w}%"></span></span></li>`;
    })
    .join('')}</ul>`;
}

async function taste(box) {
  const t = await api.get('/taste');
  box.removeAttribute('aria-busy');
  box.innerHTML = `<div class="taste">
    <section class="taste-note">
      <h2 class="h-small">Tes goûts en quelques mots</h2>
      <p class="muted small">L'IA lit ce texte à chaque recherche. Dis ce que tu aimes, ce qui t'ennuie, ce que tu ne veux jamais voir.</p>
      <form><textarea name="note" rows="4" maxlength="800" placeholder="J'aime les films lents et contemplatifs, les dialogues ciselés, le cinéma asiatique. Je déteste les comédies romantiques prévisibles et la violence gratuite.">${esc(t.note || '')}</textarea>
      <button class="btn btn-lamp" type="submit">Enregistrer</button></form>
    </section>
    <section><h2 class="h-small">Genres</h2>${bars(t.genres)}</section>
    <section><h2 class="h-small">Pays</h2>${bars(t.countries, (x) => country(x.key))}</section>
    <section><h2 class="h-small">Époques</h2>${bars(t.decades, (x) => `Années ${String(x.key).slice(2)}`)}</section>
    <section><h2 class="h-small">Thèmes qui reviennent</h2><p>${t.keywords.map((k) => `<span class="chip chip-static">${esc(k)}</span>`).join('') || '<span class="muted small">Pas encore assez d’avis.</span>'}</p></section>
    <p class="muted small">Calculé à partir de ${t.rated} avis et ${t.seen} titres vus. Les titres adorés comptent double, ceux que tu n'as pas aimés comptent contre. <a href="#/calibrer">Donner plus d'avis</a></p>
  </div>`;
  $('form', box).addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      state.me = await api.patch('/me', { tasteNote: e.target.note.value });
      toast('Tes goûts sont enregistrés. Ils comptent dès ta prochaine recherche.');
    } catch (err) {
      toastError(err);
    }
  });
}
