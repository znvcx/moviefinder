import { band } from '../score.js';
import { api } from '../api.js';
import { state, go } from '../state.js';
import { esc, $, $$, img, icon, country, toast, toastError } from '../ui.js';
import { poster, openShare } from '../components.js';

const TABS = [
  ['encours', 'En cours', 'Aucune série suivie. Indique où tu en es depuis la fiche d’une série.'],
  ['watchlist', 'À voir', 'Ta liste est vide. Ajoute des titres avec « À voir » depuis une recherche ou une fiche.'],
  ['seen', 'Vus', 'Aucun titre marqué comme vu pour le moment.'],
  ['loved', 'Coups de cœur', 'Tes coups de cœur apparaîtront ici. Ce sont eux qui comptent le plus dans tes suggestions.'],
  ['liked', 'Aimés', 'Rien ici pour le moment.'],
  ['disliked', 'Pas aimés', "Les titres que tu n'as pas aimés ou que tu as écartés. Ils ne te seront plus proposés."],
  ['listes', 'Mes listes', ''],
  ['gouts', 'Mes goûts', ''],
];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SORTS = [
  ['order', 'Ordre du programme', (a, b) => (a.position || 100000) - (b.position || 100000)],
  ['recent', 'Ajout récent', (a, b) => String(b.markedAt || '').localeCompare(String(a.markedAt || ''))],
  ['title', 'Titre', (a, b) => a.title.localeCompare(b.title, 'fr')],
  ['rating', 'Note TMDB', (a, b) => (b.vote || 0) - (a.vote || 0)],
  ['short', 'Les plus courts', (a, b) => (a.runtime || 999) - (b.runtime || 999)],
  ['year', 'Les plus récents', (a, b) => (b.year || 0) - (a.year || 0)],
];

export async function render(el, param = 'watchlist') {
  const listId = UUID_RE.test(param) ? param : null;
  const tab = listId ? 'listes' : TABS.some(([k]) => k === param) ? param : 'watchlist';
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
  if (listId) return customList(box, listId);
  if (tab === 'listes') return listsOverview(box);
  if (tab === 'encours') return following(box);

  const data = await api.get(`/library?list=${tab}`);
  for (const [k, n] of Object.entries(data.counts)) {
    const c = $(`[data-count="${k}"]`, el);
    if (c) c.textContent = n ? String(n) : '';
  }
  box.removeAttribute('aria-busy');
  const empty = TABS.find(([k]) => k === tab)[2];
  const grid = mountGrid(box, data.items, { empty, availability: tab });
  // Un titre retiré de la liste en cours disparaît de la grille.
  const onMark = (e) => {
    const { ref, mark } = e.detail;
    const still = { watchlist: mark?.watchlist, seen: mark?.seen, loved: band(mark?.rating) === 'loved', liked: band(mark?.rating) === 'liked', disliked: band(mark?.rating) === 'disliked' || mark?.hidden }[tab];
    if (!still) grid.remove(ref);
  };
  window.addEventListener('mf:mark', onMark);
  return () => window.removeEventListener('mf:mark', onMark);
}

/**
 * Grille d'affiches avec filtre (films, séries), tri, et « sur mes plateformes » quand la personne en a.
 * La disponibilité arrive après la grille : elle demande la fiche de chaque titre.
 */
function mountGrid(box, items, { empty, availability, removable = null }) {
  const hasServices = (state.me?.user.providers || []).length > 0;
  const ordered = items.some((i) => i.position);
  const sorts = SORTS.filter(([k]) => k !== 'order' || ordered);
  const opts = { media: 'all', sort: ordered ? 'order' : 'recent', mine: false };
  let services = null;
  box.innerHTML = `${
    items.length
      ? `<div class="lib-tools">
      <div class="seg seg-sm" role="radiogroup" aria-label="Filtrer">
        <label><input type="radio" name="f" value="all" checked><span>Tout</span></label>
        <label><input type="radio" name="f" value="movie"><span>Films</span></label>
        <label><input type="radio" name="f" value="tv"><span>Séries</span></label></div>
      <label class="lib-sort"><span class="sr">Trier</span><select name="sort">${sorts.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
      ${hasServices ? `<label class="check lib-mine"><input type="checkbox" name="mine" disabled><span>Sur mes plateformes <small data-mine-note>(vérification…)</small></span></label>` : ''}
    </div>`
      : ''
  }<div class="grid"></div>`;
  const paint = () => {
    const sorter = SORTS.find(([k]) => k === opts.sort)[2];
    const list = items.filter((i) => (opts.media === 'all' || i.media === opts.media) && (!opts.mine || services?.[i.ref])).sort(sorter);
    $('.grid', box).innerHTML = list.length
      ? list.map((i) => (removable ? `<div class="lib-item">${poster(i)}${i.note ? `<p class="lib-note">${esc(i.note)}</p>` : ''}<button type="button" class="link small" data-remove="${esc(i.ref)}">Retirer</button></div>` : poster(i))).join('')
      : `<p class="empty-inline">${esc(opts.mine ? 'Aucun titre de cette liste n’est inclus dans tes abonnements pour le moment.' : empty)}</p>`;
  };
  paint();
  $$('input[name=f]', box).forEach((r) => r.addEventListener('change', () => ((opts.media = r.value), paint())));
  $('select[name=sort]', box)?.addEventListener('change', (e) => ((opts.sort = e.target.value), paint()));
  const mine = $('input[name=mine]', box);
  mine?.addEventListener('change', () => ((opts.mine = mine.checked), paint()));
  if (mine && items.length) {
    api
      .get(`/library/availability?list=${encodeURIComponent(availability)}`)
      .then((r) => {
        services = r.services;
        mine.disabled = false;
        const n = items.filter((i) => services[i.ref]).length;
        $('[data-mine-note]', box).textContent = `(${n})`;
      })
      .catch(() => ($('[data-mine-note]', box).textContent = '(indisponible)'));
  }
  if (removable) {
    box.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-remove]');
      if (!b) return;
      const it = items.find((i) => i.ref === b.dataset.remove);
      b.disabled = true;
      try {
        await removable(it);
        items = items.filter((i) => i !== it);
        paint();
      } catch (err) {
        b.disabled = false;
        toastError(err);
      }
    });
  }
  return {
    remove(ref) {
      items = items.filter((i) => i.ref !== ref);
      $(`.grid [data-ref="${CSS.escape(ref)}"]`, box)?.remove();
    },
  };
}

const STATE_LABELS = { watching: 'En cours', paused: 'En pause', dropped: 'Abandonnée', done: 'Terminée' };

/** Séries suivies, regroupées par état. */
async function following(box) {
  const { items } = await api.get('/progress');
  box.removeAttribute('aria-busy');
  box.innerHTML = items.length
    ? Object.entries(STATE_LABELS)
        .map(([state, label]) => {
          const part = items.filter((i) => i.progress.state === state);
          return part.length
            ? `<h2 class="h-small">${label}</h2><div class="grid">${part.map((i) => `<div class="lib-item">${poster(i)}<p class="lib-note">Saison ${i.progress.season}, ${i.progress.episode} épisode${i.progress.episode > 1 ? 's' : ''} vu${i.progress.episode > 1 ? 's' : ''}</p></div>`).join('')}</div>`
            : '';
        })
        .join('')
    : `<p class="empty-inline">${esc(TABS.find(([k]) => k === 'encours')[2])}</p>`;
}

async function listsOverview(box) {
  const { lists } = await api.get('/lists');
  box.removeAttribute('aria-busy');
  box.innerHTML = `<form class="lib-new" autocomplete="off"><label class="sr" for="new-list">Nom de la nouvelle liste</label>
      <input id="new-list" name="name" maxlength="60" placeholder="Pour Noël, Avec les enfants, À revoir…" required>
      <button class="btn btn-lamp btn-sm" type="submit">${icon('plus')}<span>Nouvelle liste</span></button></form>
    ${
      lists.length
        ? `<ul class="lists">${lists
            .map(
              (l) => `<li><a href="#/liste/l/${esc(l.id)}"><span class="lists-art">${l.posters.slice(0, 3).map((p) => `<img src="${img(p, 'w185')}" alt="" loading="lazy">`).join('') || `<span class="lists-ph">${icon('list')}</span>`}</span>
          <span class="lists-text"><b>${esc(l.name)}</b><small>${l.count} titre${l.count > 1 ? 's' : ''}${l.shared ? ' · partagée' : ''}</small></span></a></li>`
            )
            .join('')}</ul>`
        : '<p class="empty-inline">Range tes titres comme tu veux : une liste pour les soirées en famille, une autre pour les films à revoir. Ajoute un titre depuis sa fiche, bouton « Listes ».</p>'
    }`;
  $('.lib-new', box).addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const { list } = await api.post('/lists', { name: e.target.name.value });
      go(`#/liste/l/${list.id}`);
    } catch (err) {
      btn.disabled = false;
      toastError(err);
    }
  });
}

async function customList(box, id) {
  let l;
  try {
    l = await api.get(`/lists/${id}`);
  } catch (err) {
    box.innerHTML = `<div class="empty"><h2>Liste introuvable</h2><p>${esc(err.message)}</p><a class="btn" href="#/liste/listes">Mes listes</a></div>`;
    return;
  }
  box.removeAttribute('aria-busy');
  box.innerHTML = `<header class="lib-head">
      <a class="link" href="#/liste/listes">${icon('back')} Mes listes</a>
      <h2 class="lib-title">${esc(l.name)}</h2>
      <div class="lib-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-share>${icon('share')}<span>${l.share ? 'Partagée' : 'Partager'}</span></button>
        <button type="button" class="btn btn-ghost btn-sm" data-rename>${icon('edit')}<span>Renommer</span></button>
        <button type="button" class="link danger" data-delete>Supprimer la liste</button>
      </div>
    </header><div data-grid></div>`;
  mountGrid($('[data-grid]', box), l.items, {
    empty: 'Cette liste est vide. Ajoute des titres depuis leur fiche, bouton « Listes ».',
    availability: `l:${l.id}`,
    removable: (it) => api.del(`/lists/${l.id}/items/${it.media}/${it.id}`),
  });
  $('[data-share]', box).addEventListener('click', (e) =>
    openShare('list', l.id, { trigger: e.currentTarget, onChange: (token) => ($('[data-share] span', box).textContent = token ? 'Partagée' : 'Partager') })
  );
  $('[data-rename]', box).addEventListener('click', async (e) => {
    const raw = prompt('Nouveau nom de la liste', l.name);
    const name = raw?.trim();
    if (!name || name === l.name) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await api.patch(`/lists/${l.id}`, { name });
      l.name = name;
      $('.lib-title', box).textContent = l.name;
      toast('Liste renommée.');
    } catch (err) {
      toastError(err);
    } finally {
      btn.disabled = false;
    }
  });
  $('[data-delete]', box).addEventListener('click', async (e) => {
    if (!confirm(`Supprimer la liste « ${l.name} » ? Les titres restent dans tes avis.`)) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await api.del(`/lists/${l.id}`);
      toast('Liste supprimée.');
      go('#/liste/listes');
    } catch (err) {
      btn.disabled = false;
      toastError(err);
    }
  });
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
      <form><label class="sr" for="taste-note-input">Tes goûts en quelques mots</label>
      <textarea id="taste-note-input" name="note" rows="4" maxlength="800" placeholder="J'aime les films lents et contemplatifs, les dialogues ciselés, le cinéma asiatique. Je déteste les comédies romantiques prévisibles et la violence gratuite.">${esc(t.note || '')}</textarea>
      <button class="btn btn-lamp" type="submit">Enregistrer</button></form>
    </section>
    <section><h2 class="h-small">Genres</h2>${bars(t.genres)}</section>
    <section><h2 class="h-small">Pays</h2>${bars(t.countries, (x) => country(x.key))}</section>
    <section><h2 class="h-small">Époques</h2>${bars(t.decades, (x) => `Années ${String(x.key).slice(2)}`)}</section>
    <section><h2 class="h-small">Thèmes qui reviennent</h2><p>${t.keywords.map((k) => `<span class="chip chip-static">${esc(k)}</span>`).join('') || '<span class="muted small">Pas encore assez d’avis.</span>'}</p></section>
    <p class="muted small">Calculé à partir de ${t.rated} avis et ${t.seen} titres vus. Tes coups de cœur comptent double, ceux que tu n'as pas aimés comptent contre. <a href="#/calibrer">Donner plus d'avis</a></p>
  </div>`;
  $('form', box).addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      state.me = await api.patch('/me', { tasteNote: e.target.note.value });
      toast('Tes goûts sont enregistrés. Ils comptent dès ta prochaine recherche.');
    } catch (err) {
      toastError(err);
    } finally {
      btn.disabled = false;
    }
  });
}
