// Briques réutilisées par les vues : affiches, rangées, boutons d'avis, bande-annonce, lumière d'ambiance.
import { api } from './api.js';
import { state, setMark, markFor } from './state.js';
import { esc, img, icon, toast, toastError, $, $$, years } from './ui.js';

export const titleHref = (t) => `#/t/${t.media}/${t.id}`;

/** Affiche cliquable (rangées, grilles). */
export function poster(t, { size = 'w342', caption = true } = {}) {
  const m = markFor(t);
  const badges = [
    m?.rating === 2 ? `<span class="badge badge-love" title="Adoré">${icon('hearted')}</span>` : '',
    m?.rating === 1 ? `<span class="badge" title="Aimé">${icon('up')}</span>` : '',
    m?.seen && !m?.rating ? `<span class="badge" title="Vu">${icon('eye')}</span>` : '',
    m?.watchlist ? `<span class="badge badge-lamp" title="À voir">${icon('bookmarked')}</span>` : '',
  ].join('');
  const src = img(t.poster, size);
  return `<a class="poster" href="${titleHref(t)}" data-ref="${esc(t.ref || '')}" data-poster>
    <span class="poster-frame">${src ? `<img src="${src}" alt="" loading="lazy" decoding="async">` : `<span class="poster-empty">${esc(t.title)}</span>`}
      <span class="poster-badges" data-badges="${esc(t.ref || '')}">${badges}</span></span>
    ${caption ? `<span class="poster-cap"><span class="poster-title">${esc(t.title)}</span><span class="poster-year">${esc(years(t))}${t.media === 'tv' ? ' · série' : ''}</span></span>` : ''}
  </a>`;
}

/** Rangée défilante d'affiches avec titre. */
export function row({ id, title, hint, items }) {
  if (!items?.length) return '';
  return `<section class="row" data-row="${esc(id)}">
    <header class="row-head"><h2>${esc(title)}</h2>${hint ? `<p>${esc(hint)}</p>` : ''}
      <span class="row-nav"><button type="button" class="icon-btn" data-scroll="-1" aria-label="Défiler vers la gauche">${icon('left')}</button><button type="button" class="icon-btn" data-scroll="1" aria-label="Défiler vers la droite">${icon('right')}</button></span>
    </header>
    <div class="row-track">${items.map((t) => poster(t)).join('')}</div>
  </section>`;
}

export function bindRows(root) {
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-scroll]');
    if (!b) return;
    const track = b.closest('.row').querySelector('.row-track');
    track.scrollBy({ left: Number(b.dataset.scroll) * track.clientWidth * 0.85, behavior: 'smooth' });
  });
}

// ---------------------------------------------------------------- avis (vu, aimé, à voir…)

const ACTIONS = {
  watchlist: { label: (m) => (m?.watchlist ? 'Dans ta liste' : 'À voir'), icon: (m) => (m?.watchlist ? 'bookmarked' : 'bookmark'), on: (m) => !!m?.watchlist, body: (m) => ({ watchlist: !m?.watchlist }) },
  seen: { label: (m) => (m?.seen ? 'Vu' : 'Déjà vu'), icon: (m) => (m?.seen ? 'seen' : 'eye'), on: (m) => !!m?.seen, body: (m) => ({ seen: !m?.seen }) },
  love: { label: () => 'Adoré', icon: (m) => (m?.rating === 2 ? 'hearted' : 'heart'), on: (m) => m?.rating === 2, body: (m) => ({ rating: m?.rating === 2 ? null : 2 }) },
  like: { label: () => 'Aimé', icon: () => 'up', on: (m) => m?.rating === 1, body: (m) => ({ rating: m?.rating === 1 ? null : 1 }) },
  dislike: { label: () => 'Pas aimé', icon: () => 'down', on: (m) => m?.rating === -1, body: (m) => ({ rating: m?.rating === -1 ? null : -1 }) },
  hide: { label: (m) => (m?.hidden ? 'Écarté' : 'Pas pour moi'), icon: () => 'x', on: (m) => !!m?.hidden, body: (m) => ({ hidden: !m?.hidden }) },
};

const CONFIRM = {
  watchlist: (m) => (m.watchlist ? 'Ajouté à ta liste « À voir ».' : 'Retiré de ta liste.'),
  seen: (m) => (m.seen ? 'Noté comme vu. Dis-nous si tu as aimé : tes prochaines suggestions en tiendront compte.' : 'Retiré des titres vus.'),
  love: (m) => (m.rating === 2 ? 'Coup de cœur enregistré.' : 'Avis retiré.'),
  like: (m) => (m.rating === 1 ? 'Noté : tu as aimé.' : 'Avis retiré.'),
  dislike: (m) => (m.rating === -1 ? 'Noté : pas pour toi. On évitera ce genre de titre.' : 'Avis retiré.'),
  hide: (m) => (m.hidden ? 'Écarté de tes suggestions.' : 'De nouveau proposé.'),
};

/** Groupe de boutons d'avis. set : liste d'actions ; variant : 'full' (libellés) ou 'compact' (icônes). */
export function marks(t, { set = ['watchlist', 'seen', 'love', 'like', 'dislike'], variant = 'full' } = {}) {
  return `<div class="marks marks-${variant}" data-marks="${esc(t.ref)}" data-media="${t.media}" data-id="${t.id}" data-set="${set.join(',')}" data-variant="${variant}" role="group" aria-label="Ton avis">${marksInner(t.ref, markFor(t), set, variant)}</div>`;
}

function marksInner(ref, m, set, variant) {
  return set
    .map((a) => {
      const def = ACTIONS[a];
      const on = def.on(m);
      return `<button type="button" class="mark mark-${a}${on ? ' on' : ''}" data-mark="${a}" aria-pressed="${on}" ${variant === 'compact' ? `aria-label="${esc(def.label(m))}" title="${esc(def.label(m))}"` : ''}>${icon(def.icon(m))}${variant === 'compact' ? '' : `<span>${esc(def.label(m))}</span>`}</button>`;
    })
    .join('');
}

/** Un seul écouteur pour tous les boutons d'avis de l'application. */
export function bindMarks() {
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-mark]');
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    const group = b.closest('[data-marks]');
    const ref = group.dataset.marks;
    const action = b.dataset.mark;
    const before = state.marks.get(ref) ?? currentMark(group);
    b.classList.add('busy');
    try {
      const { mark } = await api.put(`/marks/${group.dataset.media}/${group.dataset.id}`, ACTIONS[action].body(before));
      setMark(ref, mark);
      if (action === 'love' && mark?.rating === 2) burst(b);
      toast(CONFIRM[action](mark || {}), {
        action: 'Annuler',
        onAction: async () => {
          const restore = { seen: !!before?.seen, rating: before?.rating ?? null, watchlist: !!before?.watchlist, hidden: !!before?.hidden };
          const r = await api.put(`/marks/${group.dataset.media}/${group.dataset.id}`, restore).catch(toastError);
          if (r) setMark(ref, r.mark);
        },
      });
    } catch (err) {
      toastError(err);
    } finally {
      b.classList.remove('busy');
    }
  });
  window.addEventListener('mf:mark', (e) => {
    const { ref, mark } = e.detail;
    for (const g of $$(`[data-marks="${CSS.escape(ref)}"]`)) g.innerHTML = marksInner(ref, mark, g.dataset.set.split(','), g.dataset.variant);
    for (const p of $$(`[data-badges="${CSS.escape(ref)}"]`)) {
      const tmp = document.createElement('div');
      tmp.innerHTML = poster({ ref, media: 'movie', id: 0, title: '', mark });
      p.innerHTML = $('[data-badges]', tmp).innerHTML;
    }
  });
}

function currentMark(group) {
  const on = (a) => !!group.querySelector(`[data-mark="${a}"].on`);
  return { watchlist: on('watchlist'), seen: on('seen'), rating: on('love') ? 2 : on('like') ? 1 : on('dislike') ? -1 : null, hidden: on('hide') };
}

/** Petite gerbe de cœurs : le seul effet appuyé de l'application, réservé au coup de cœur. */
function burst(el) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const r = el.getBoundingClientRect();
  for (let i = 0; i < 7; i++) {
    const s = document.createElement('span');
    s.className = 'burst';
    s.innerHTML = icon('hearted');
    s.style.left = `${r.left + r.width / 2}px`;
    s.style.top = `${r.top + r.height / 2}px`;
    s.style.setProperty('--dx', `${(Math.random() - 0.5) * 120}px`);
    s.style.setProperty('--dy', `${-40 - Math.random() * 70}px`);
    s.style.setProperty('--r', `${(Math.random() - 0.5) * 60}deg`);
    document.body.append(s);
    setTimeout(() => s.remove(), 900);
  }
}

// ---------------------------------------------------------------- bande-annonce

export function openTrailer(key, title = '') {
  if (key && typeof key === 'object') key = key.key;
  if (!/^[\w-]{6,20}$/.test(key || '')) return;
  const dlg = document.createElement('dialog');
  dlg.className = 'trailer';
  dlg.innerHTML = `<div class="trailer-box">
      <iframe src="https://www.youtube-nocookie.com/embed/${key}?autoplay=1&rel=0&modestbranding=1" title="Bande-annonce ${esc(title)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>
    </div>
    <button type="button" class="icon-btn trailer-close" aria-label="Fermer la bande-annonce">${icon('x')}</button>`;
  document.body.append(dlg);
  const close = () => {
    dlg.close();
    dlg.remove();
  };
  dlg.querySelector('.trailer-close').addEventListener('click', close);
  dlg.addEventListener('click', (e) => e.target === dlg && close());
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();
}

// ---------------------------------------------------------------- lumière d'ambiance

/**
 * Le fond de l'application prend la lumière de l'image affichée (affiche ou décor flouté),
 * comme une salle éclairée par l'écran. Deux couches se relaient pour un fondu enchaîné.
 */
let ambientCurrent = '';
export function ambient(path, size = 'w780') {
  const url = img(path, size);
  if (url === ambientCurrent) return;
  ambientCurrent = url;
  const layers = $$('.ambient-layer');
  if (layers.length < 2) return;
  const [a, b] = layers;
  const next = a.classList.contains('on') ? b : a;
  const prev = next === a ? b : a;
  if (!url) {
    prev.classList.remove('on');
    return;
  }
  const pre = new Image();
  pre.onload = () => {
    if (ambientCurrent !== url) return;
    next.style.backgroundImage = `url("${url}")`;
    next.classList.add('on');
    prev.classList.remove('on');
  };
  pre.src = url;
}

/** Note TMDB discrète, en barre de remplissage. */
export function meter(score, label = '') {
  const v = Math.max(0, Math.min(100, Number(score) || 0));
  return `<span class="meter" title="${esc(label)}"><span class="meter-bar"><span style="width:${v}%"></span></span><span class="meter-val">${v}<small> %</small></span></span>`;
}
