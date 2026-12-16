// Calibrage : une pile d'affiches connues, que l'on trie d'un geste (ou au clavier).
import { api } from '../api.js';
import { state, setMark } from '../state.js';
import { esc, img, icon, $, years, genre, toastError } from '../ui.js';
import { ambient } from '../components.js';

const CHOICES = {
  love: { keys: ['ArrowUp'], body: { rating: 2 } },
  like: { keys: ['ArrowRight'], body: { rating: 1 } },
  dislike: { keys: ['ArrowLeft'], body: { rating: -1 } },
  // Vu, sans avis : le titre ne sera plus suggéré, sans peser sur les goûts.
  seen: { keys: ['v', 'V'], body: { seen: true } },
  // Pas vu (ou rien à en dire) : rien n'est enregistré, le titre ne revient simplement plus ici.
  skip: { keys: ['ArrowDown', ' '], body: null },
};

// Titres passés, mémorisés sur cet appareil pour ne pas les reproposer.
const skipKey = () => `mf:calib-skip:${state.me?.id || ''}`;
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
  const skipped = loadSkipped();
  const shown = new Set();
  el.innerHTML = `<div class="page calib">
    <header class="calib-head">
      <h1 class="h-page">Ton avis sur des titres connus</h1>
      <p class="lede">Glisse l'affiche, ou utilise les boutons : chaque avis affine tes suggestions. Pas vu ou pas d'avis ? Passe au suivant. Arrête quand tu veux.</p>
    </header>
    <div class="calib-stage">
      <div class="deck" aria-live="polite"></div>
      <div class="calib-buttons">
        <button type="button" class="calib-btn dislike" data-choice="dislike">${icon('down')}<span>Pas aimé</span><kbd>←</kbd></button>
        <button type="button" class="calib-btn like" data-choice="like">${icon('up')}<span>Aimé</span><kbd>→</kbd></button>
        <button type="button" class="calib-btn love" data-choice="love">${icon('hearted')}<span>Coup de cœur</span><kbd>↑</kbd></button>
      </div>
      <div class="calib-neutral">
        <button type="button" class="calib-pass" data-choice="skip">${icon('right')}<span>Passer<small>pas vu, ou pas d'avis</small></span><kbd>↓</kbd></button>
        <button type="button" class="calib-pass" data-choice="seen">${icon('seen')}<span>Vu, sans avis<small>ne plus me le suggérer</small></span><kbd>V</kbd></button>
      </div>
      <p class="calib-count"><span data-count>0</span> avis donnés. <a href="#/" class="link" data-done>Terminer</a></p>
    </div>
  </div>`;
  const deck = $('.deck', el);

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
      paint();
    } finally {
      refilling = false;
    }
  }

  function paint() {
    const top = queue.slice(0, 3);
    if (!top.length) {
      deck.innerHTML = `<div class="deck-empty"><p>Plus de titres à proposer pour le moment.</p><a class="btn btn-lamp" href="#/">Voir mes suggestions</a></div>`;
      return;
    }
    deck.innerHTML = top
      .map(
        (t, i) => `<article class="card${i === 0 ? ' is-top' : ''}" style="--depth:${i}" data-ref="${esc(t.ref)}" ${i === 0 ? 'tabindex="0" aria-label="' + esc(`${t.title}, ${years(t)}`) + '"' : 'aria-hidden="true"'}>
          <img src="${img(t.poster, 'w500')}" alt="" draggable="false">
          <div class="card-cap"><b>${esc(t.title)}</b><small>${esc(years(t))} ${t.media === 'tv' ? 'série' : 'film'}${t.genres[0] ? `, ${esc(genre(t.genres[0]).toLowerCase())}` : ''}</small></div>
          <span class="stamp stamp-like">Aimé</span><span class="stamp stamp-dislike">Pas aimé</span><span class="stamp stamp-love">Coup de cœur</span><span class="stamp stamp-skip">Passé</span><span class="stamp stamp-seen">Vu</span>
        </article>`
      )
      .reverse()
      .join('');
    if (top[0].backdrop) ambient(top[0].backdrop);
    bindDrag($('.card.is-top', deck));
  }

  async function choose(choice) {
    const t = queue[0];
    const card = $('.card.is-top', deck);
    if (!t || !card || card.classList.contains('gone')) return;
    card.classList.add('gone', `gone-${choice}`);
    queue.shift();
    setTimeout(paint, 280);
    if (queue.length < 6) refill().catch(() => {});
    if (choice === 'skip') {
      skipped.add(t.ref);
      saveSkipped(skipped);
    }
    if (CHOICES[choice].body) {
      count++;
      $('[data-count]', el).textContent = String(count);
      try {
        const { mark } = await api.put(`/marks/${t.media}/${t.id}`, CHOICES[choice].body);
        setMark(t.ref, mark);
      } catch (err) {
        toastError(err);
      }
    }
  }

  function bindDrag(card) {
    if (!card) return;
    let x0 = 0;
    let y0 = 0;
    let dx = 0;
    let dy = 0;
    let dragging = false;
    const verdict = () => (Math.abs(dx) > Math.abs(dy) ? (dx > 90 ? 'like' : dx < -90 ? 'dislike' : null) : dy < -90 ? 'love' : dy > 90 ? 'skip' : null);
    card.addEventListener('pointerdown', (e) => {
      dragging = true;
      x0 = e.clientX;
      y0 = e.clientY;
      card.setPointerCapture(e.pointerId);
      card.classList.add('dragging');
    });
    card.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      dx = e.clientX - x0;
      dy = e.clientY - y0;
      card.style.transform = `translate(${dx}px, ${dy}px) rotate(${dx / 18}deg)`;
      card.dataset.hint = verdict() || '';
    });
    const end = () => {
      if (!dragging) return;
      dragging = false;
      card.classList.remove('dragging');
      const v = verdict();
      if (v) {
        card.style.transform = '';
        choose(v);
      } else {
        card.style.transform = '';
        card.dataset.hint = '';
      }
      dx = dy = 0;
    };
    card.addEventListener('pointerup', end);
    card.addEventListener('pointercancel', end);
  }

  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-choice]');
    if (b) choose(b.dataset.choice);
  });
  const onKey = (e) => {
    // Alt+← (retour), Ctrl+V… ne sont pas des avis ; une fiche ou une fenêtre ouverte par-dessus non plus.
    if (e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
    if (document.body.classList.contains('sheet-open') || document.querySelector('dialog[open]')) return;
    if (e.target.closest?.('input, textarea, select')) return;
    if (e.key === ' ' && e.target.closest?.('button, a')) return;
    const c = Object.entries(CHOICES).find(([, v]) => v.keys.includes(e.key));
    if (c) {
      e.preventDefault();
      choose(c[0]);
    }
  };
  document.addEventListener('keydown', onKey);
  $('[data-done]', el).addEventListener('click', () => api.patch('/me', { calibrated: true }).then((me) => (state.me = me)).catch(() => {}));
  try {
    await refill();
  } catch (err) {
    deck.innerHTML = `<div class="deck-empty"><p>${esc(err.message)}</p></div>`;
  }
  return () => document.removeEventListener('keydown', onKey);
}
