// Calibrage : note les films et séries déjà vus pour affiner tes suggestions.
import { api } from '../api.js';
import { state, setMark } from '../state.js';
import { esc, img, icon, $, years, genre, toastError } from '../ui.js';
import { ambient } from '../components.js';

import { bindRating, rateControl } from '../rate.js';

// Titres passés, mémorisés sur cet appareil pour ne pas les reproposer.
const skipKey = () => `mf:calib-skip:${state.me?.user?.id || ''}`;
function loadSkipped() {
  try {
    return new Set(JSON.parse(localStorage.getItem(skipKey()) || '[]'));
  } catch {
    return new Set();
  }
}
function saveSkipped(set) {
  try {
    localStorage.setItem(skipKey(), JSON.stringify([...set].slice(-600)));
  } catch {}
}

export async function render(el) {
  let round = 1;
  let queue = [];
  let count = 0;
  let refilling = false;
  let saving = false;
  let unbindRating;
  const skipped = loadSkipped();
  const shown = new Set();
  // Choix faits pendant cette visite, pour pouvoir revenir en arrière.
  const history = [];
  el.innerHTML = `<div class="page calib">
    <header class="calib-head">
      <h1 class="h-page">Ton avis sur des titres connus</h1>
      <p class="lede">Note les titres que tu as vus de 0 à 10 pour affiner tes suggestions. Tu peux aussi passer au suivant.</p>
    </header>
    <div class="calib-stage">
      <div class="deck" aria-live="polite"></div>
      <div class="calib-rate"></div>
      <div class="calib-neutral">
        <button type="button" class="calib-pass" data-choice="skip">${icon('right')}<span>Passer<small>pas vu, ou pas d'avis</small></span><kbd>↓</kbd></button>
        <button type="button" class="calib-pass" data-choice="seen">${icon('seen')}<span>Vu, sans avis<small>ne plus me le suggérer</small></span><kbd>V</kbd></button>
      </div>
      <p class="calib-count"><span data-count>0</span> avis donnés. <a href="#/" class="link" data-done>Terminer</a> <button type="button" class="link" data-back hidden>Revenir au titre précédent</button></p>
    </div>
  </div>`;
  const deck = $('.deck', el);
  const ratingBox = $('.calib-rate', el);
  const neutral = $('.calib-neutral', el);
  const backButton = $('[data-back]', el);

  async function refill() {
    if (refilling || round > 5) return;
    refilling = true;
    try {
      while (round <= 5) {
        const { items } = await api.get(`/calibrate?round=${round++}`);
        for (const i of items) {
          if (skipped.has(i.ref) || shown.has(i.ref)) continue;
          shown.add(i.ref);
          queue.push(i);
        }
        // Une manche entièrement déjà passée : on essaie la suivante (le serveur en propose cinq).
        if (queue.length || !items.length) break;
      }
    } finally {
      refilling = false;
    }
  }

  function paint() {
    unbindRating?.();
    const top = queue.slice(0, 3);
    ratingBox.hidden = neutral.hidden = !top.length;
    backButton.hidden = !history.length;
    if (!top.length) {
      deck.innerHTML = `<div class="deck-empty"><p>Plus de titres à proposer pour le moment.</p><a class="btn btn-lamp" href="#/">Voir mes suggestions</a></div>`;
      return;
    }
    deck.innerHTML = top
      .map(
        (t, i) => `<article class="card${i === 0 ? ' is-top' : ''}" style="--depth:${i}" data-ref="${esc(t.ref)}" ${i === 0 ? 'tabindex="0" aria-label="' + esc(`${t.title}, ${years(t)}`) + '"' : 'aria-hidden="true"'}>
          <img src="${img(t.poster, 'w500')}" alt="" draggable="false">
          <div class="card-cap"><b>${esc(t.title)}</b><small>${esc(years(t))} ${t.media === 'tv' ? 'série' : 'film'}${t.genres[0] ? `, ${esc(genre(t.genres[0]).toLowerCase())}` : ''}</small></div>
        </article>`
      )
      .reverse()
      .join('');
    if (top[0].backdrop) ambient(top[0].backdrop);
    ratingBox.innerHTML = rateControl({ label: `Ta note pour « ${top[0].title} »` });
    unbindRating = bindRating($('.rate', ratingBox), (note) => choose('rate', note, top[0]), null, { advance: true });
  }

  async function choose(choice, note, expected = queue[0]) {
    const t = queue[0];
    if (!t || t !== expected || saving) return;
    lock(true);
    try {
      if (choice === 'skip') {
        skipped.add(t.ref);
        saveSkipped(skipped);
      } else {
        const { mark } = await api.put(`/marks/${t.media}/${t.id}`, choice === 'rate' ? { rating: note } : { seen: true });
        setMark(t.ref, mark);
        $('[data-count]', el).textContent = String(++count);
      }
      history.push({ t, choice });
      queue.shift();
      if (!queue.length) await refill().catch(toastError);
      paint();
      if (choice === 'rate') $('.rate input', ratingBox)?.focus({ preventScroll: true });
    } finally {
      lock(false);
    }
  }

  function lock(on) {
    saving = on;
    for (const button of [...neutral.querySelectorAll('button'), backButton]) button.disabled = on;
  }

  // Remet le dernier titre en tête et efface l'avis donné (/calibrate ne propose que des titres sans avis).
  async function back() {
    const last = history.at(-1);
    if (!last || saving) return;
    lock(true);
    try {
      const { t, choice } = last;
      if (choice === 'skip') {
        skipped.delete(t.ref);
        saveSkipped(skipped);
      } else {
        const { mark } = await api.put(`/marks/${t.media}/${t.id}`, { seen: false, rating: null, watchlist: false, hidden: false });
        setMark(t.ref, mark);
        $('[data-count]', el).textContent = String(--count);
      }
      history.pop();
      queue.unshift(t);
      paint();
      $('.card.is-top', deck)?.focus({ preventScroll: true });
    } finally {
      lock(false);
    }
  }

  backButton.addEventListener('click', () => back().catch(toastError));
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-choice]');
    if (b) choose(b.dataset.choice).catch(toastError);
  });
  const onKey = (e) => {
    // Alt+← (retour), Ctrl+V… ne sont pas des avis ; une fiche ou une fenêtre ouverte par-dessus non plus.
    if (e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
    if (document.querySelector('dialog[open]')) return;
    if (e.target.closest?.('input, textarea, select')) return;
    if (e.key === ' ' && e.target.closest?.('button, a')) return;
    const choice = e.key === 'ArrowDown' || e.key === ' ' ? 'skip' : e.key.toLowerCase() === 'v' ? 'seen' : null;
    if (choice) {
      e.preventDefault();
      choose(choice).catch(toastError);
    }
  };
  document.addEventListener('keydown', onKey);
  $('[data-done]', el).addEventListener('click', () => api.patch('/me', { calibrated: true }).then((me) => (state.me = me)).catch(() => {}));
  try {
    await refill();
    paint();
  } catch (err) {
    deck.innerHTML = `<div class="deck-empty"><p>${esc(err.message)}</p></div>`;
  }
  return () => {
    unbindRating?.();
    document.removeEventListener('keydown', onKey);
  };
}
