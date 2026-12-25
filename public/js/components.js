// Briques réutilisées par les vues : affiches, rangées, boutons d'avis, bande-annonce, lumière d'ambiance.
import { api } from './api.js';
import { setMark, markFor, titleHref } from './state.js';
import { esc, img, icon, toast, toastError, $, $$, years, shortDate, appUrl, copyText } from './ui.js';

import { band } from './score.js';
import { openRating, rateButton, saveRating } from './rate.js';

export { titleHref };

/** Affiche cliquable (rangées, grilles). */
export function poster(t, { size = 'w342', caption = true } = {}) {
  const m = markFor(t);
  const badges = [
    m?.rating != null ? `<span class="badge badge-score" data-band="${band(m.rating)}" title="Ta note : ${m.rating}/10">${m.rating}/10</span>` : '',
    m?.seen && m.rating == null ? `<span class="badge" title="Vu">${icon('eye')}</span>` : '',
    m?.watchlist ? `<span class="badge badge-lamp" title="À voir">${icon('bookmarked')}</span>` : '',
  ].join('');
  const src = img(t.poster, size);
  return `<a class="poster" href="${titleHref(t)}" data-ref="${esc(t.ref || '')}" data-poster>
    <span class="poster-frame">${src ? `<img src="${src}" alt="" loading="lazy" decoding="async">` : `<span class="poster-empty">${esc(t.title)}</span>`}
      <span class="poster-badges" data-badges="${esc(t.ref || '')}">${badges}</span></span>
    ${caption ? `<span class="poster-cap"><span class="poster-title">${esc(t.title)}</span><span class="poster-year">${t.soon ? `<b class="poster-soon">${esc(shortDate(t.soon))}</b>` : esc(years(t))}${t.media === 'tv' ? ' · série' : ''}</span></span>` : ''}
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
  hide: { label: (m) => (m?.hidden ? 'Écarté' : 'Pas pour moi'), icon: () => 'x', on: (m) => !!m?.hidden, body: (m) => ({ hidden: !m?.hidden }) },
};

const CONFIRM = {
  watchlist: (m) => (m.watchlist ? 'Ajouté à ta liste « À voir ».' : 'Retiré de ta liste.'),
  seen: (m) => (m.seen ? 'Noté comme vu. Dis-nous si tu as aimé : tes prochaines suggestions en tiendront compte.' : 'Retiré des titres vus.'),
  hide: (m) => (m.hidden ? 'Écarté de tes suggestions.' : 'De nouveau proposé.'),
};

/** Groupe de boutons d'avis. set : liste d'actions ; variant : 'full' (libellés) ou 'compact' (icônes). */
export function marks(t, { set = ['watchlist', 'seen', 'rate'], variant = 'full' } = {}) {
  const mark = markFor(t);
  return `<div class="marks marks-${variant}" data-marks="${esc(t.ref)}" data-media="${t.media}" data-id="${t.id}" data-title="${esc(t.title)}" data-initial="${esc(JSON.stringify(mark))}" data-set="${set.join(',')}" data-variant="${variant}" role="group" aria-label="Ton avis">${marksInner(t.ref, mark, set, variant)}</div>`;
}

function marksInner(ref, m, set, variant) {
  return set
    .map((a) => {
      if (a === 'rate') return rateButton(ref, m, variant === 'full');
      const def = ACTIONS[a];
      const on = def.on(m);
      return `<button type="button" class="mark mark-${a}${on ? ' on' : ''}" data-mark="${a}" aria-pressed="${on}" ${variant === 'compact' ? `aria-label="${esc(def.label(m))}" title="${esc(def.label(m))}"` : ''}>${icon(def.icon(m))}${variant === 'compact' ? '' : `<span>${esc(def.label(m))}</span>`}</button>`;
    })
    .join('');
}

/** Un seul écouteur pour tous les boutons d'avis de l'application. */
export function bindMarks() {
  document.addEventListener('click', async (e) => {
    const rate = e.target.closest('[data-rate-open]');
    if (rate) {
      const group = rate.closest('[data-marks]');
      const t = { ref: group.dataset.marks, media: group.dataset.media, id: group.dataset.id };
      const mark = markFor({ ...t, mark: JSON.parse(group.dataset.initial) });
      openRating(group.dataset.title, mark?.rating ?? null, (note) => saveRating(t, note), () => $('[data-rate-open]', group));
      return;
    }
    const b = e.target.closest('[data-mark]');
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    const group = b.closest('[data-marks]');
    const ref = group.dataset.marks;
    const action = b.dataset.mark;
    const before = markFor({ ref, mark: JSON.parse(group.dataset.initial) });
    b.classList.add('busy');
    try {
      const { mark } = await api.put(`/marks/${group.dataset.media}/${group.dataset.id}`, ACTIONS[action].body(before));
      setMark(ref, mark);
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

// ---------------------------------------------------------------- bande-annonce

export function openTrailer(key, title = '') {
  if (key && typeof key === 'object') key = key.key;
  if (!/^[\w-]{6,20}$/.test(key || '')) return;
  const dlg = document.createElement('dialog');
  dlg.className = 'trailer';
  dlg.setAttribute('aria-label', `Bande-annonce ${title}`.trim());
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

// ---------------------------------------------------------------- fenêtres (partage, listes)

let modalCount = 0;

/** Petite fenêtre modale ; se ferme par Échap, le bouton ou un clic à côté, et disparaît du DOM. */
export function modal(title, body, { cls = '' } = {}) {
  const dlg = document.createElement('dialog');
  dlg.className = `pop ${cls}`;
  const titleId = `pop-title-${++modalCount}`;
  dlg.setAttribute('aria-labelledby', titleId);
  dlg.innerHTML = `<div class="pop-box"><header class="pop-head"><h2 id="${titleId}">${esc(title)}</h2><button type="button" class="icon-btn" data-close aria-label="Fermer">${icon('x')}</button></header><div class="pop-body">${body}</div></div>`;
  document.body.append(dlg);
  const close = () => dlg.close();
  dlg.querySelector('[data-close]').addEventListener('click', close);
  dlg.addEventListener('click', (e) => e.target === dlg && close());
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();
  return dlg;
}

const SHARE_WHAT = { search: 'cette recherche', list: 'cette liste', title: 'ce titre' };

/** Crée (ou retrouve) le lien de partage et le propose : copier, partager, ou arrêter de partager. */
export async function openShare(kind, target, { onChange, trigger } = {}) {
  if (trigger) trigger.disabled = true;
  let token;
  try {
    token = (await api.post('/shares', { kind, target })).token;
  } catch (err) {
    return toastError(err);
  } finally {
    if (trigger) trigger.disabled = false;
  }
  onChange?.(token);
  const url = appUrl(`#/partage/${token}`);
  const dlg = modal(`Partager ${SHARE_WHAT[kind]}`, `
    <p class="muted small">Toute personne qui a ce lien voit ${SHARE_WHAT[kind]}, même sans compte. Elle voit ton prénom, pas ton adresse.</p>
    <div class="share-row"><input class="share-url" readonly value="${esc(url)}" aria-label="Lien de partage"><button type="button" class="btn btn-lamp btn-sm" data-copy>Copier</button></div>
    <div class="form-actions">${navigator.share ? `<button type="button" class="btn btn-ghost btn-sm" data-native>${icon('share')}<span>Envoyer…</span></button>` : ''}
    <button type="button" class="link danger" data-revoke>Ne plus partager</button></div>`);
  const input = $('.share-url', dlg);
  input.addEventListener('focus', () => input.select());
  $('[data-copy]', dlg).addEventListener('click', async () => {
    if (await copyText(url)) toast('Lien copié.');
    else {
      input.focus();
      toast('Sélectionne le lien et copie-le.');
    }
  });
  $('[data-native]', dlg)?.addEventListener('click', () => navigator.share({ url }).catch(() => {}));
  $('[data-revoke]', dlg).addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await api.del(`/shares/${token}`);
      onChange?.(null);
      dlg.close();
      toast('Le lien ne marche plus.');
    } catch (err) {
      btn.disabled = false;
      toastError(err);
    }
  });
}

/** Ajouter un titre à ses listes personnelles, ou en créer une. lists : [{ id, name, has }]. */
export function openListPicker(t, lists, { onChange } = {}) {
  const paint = () =>
    lists.length
      ? `<ul class="pick-lists">${lists.map((l) => `<li><label class="check"><input type="checkbox" data-list="${esc(l.id)}" ${l.has ? 'checked' : ''}><span>${esc(l.name)}</span></label></li>`).join('')}</ul>`
      : '<p class="muted small">Tu n’as pas encore de liste. Crée la première :</p>';
  const dlg = modal('Ajouter à une liste', `<div data-lists>${paint()}</div>
    <form class="share-row" data-new><input name="name" maxlength="60" placeholder="Nouvelle liste (Pour Noël, Avec les enfants…)" aria-label="Nom de la nouvelle liste" required><button class="btn btn-ghost btn-sm" type="submit">${icon('plus')}<span>Créer</span></button></form>`);
  dlg.addEventListener('change', async (e) => {
    const box = e.target.closest('[data-list]');
    if (!box) return;
    const l = lists.find((x) => x.id === box.dataset.list);
    try {
      if (box.checked) await api.put(`/lists/${l.id}/items/${t.media}/${t.id}`);
      else await api.del(`/lists/${l.id}/items/${t.media}/${t.id}`);
      l.has = box.checked;
      onChange?.(lists);
    } catch (err) {
      box.checked = !box.checked;
      toastError(err);
    }
  });
  $('[data-new]', dlg).addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const { list } = await api.post('/lists', { name: e.target.name.value, item: { media: t.media, id: t.id } });
      lists.unshift({ id: list.id, name: list.name, has: true });
      e.target.reset();
      $('[data-lists]', dlg).innerHTML = paint();
      onChange?.(lists);
      toast(`Ajouté à « ${list.name} ».`);
    } catch (err) {
      toastError(err);
    } finally {
      btn.disabled = false;
    }
  });
}
