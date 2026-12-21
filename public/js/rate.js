import { api } from './api.js';
import { markFor, setMark } from './state.js';
import { $, esc, icon, toast, toastError } from './ui.js';
import { DISLIKED, LIKED, MAX, band } from './score.js';

export function rateControl({ value = null, ref = '', label = 'Ta note', removable = false } = {}) {
  return `<div class="rate" data-rate="${esc(ref)}" data-band="${band(value) || ''}">
    <div class="rate-head"><span>${esc(label)}</span><output>${value == null ? 'Sans note' : `${value}/10`}</output></div>
    <input type="range" min="0" max="${MAX}" step="1" value="${value ?? 5}" aria-label="${esc(label)}, de 0 à 10">
    <div class="rate-scale" aria-hidden="true"><span>0</span><span>5</span><span>10</span></div>
    <p class="rate-guide"><span>${DISLIKED} · Négatif</span><span>5 · Neutre</span><span>${LIKED} · Positif</span></p>
    ${removable ? `<button type="button" class="link rate-clear" ${value == null ? 'hidden' : ''}>Retirer ma note</button>` : ''}
  </div>`;
}

export function bindRating(box, save, value = null, { sync = false, advance = false } = {}) {
  const input = $('input', box);
  const output = $('output', box);
  const clear = $('.rate-clear', box);
  let saved = value;
  let pending;
  let saving = false;
  let keyboardTimer;
  let pointer;

  function paint(note) {
    input.value = note ?? 5;
    const meaning = note <= DISLIKED ? 'négatif' : note >= LIKED ? 'positif' : 'neutre';
    input.setAttribute('aria-valuetext', note == null ? 'Sans note' : `${note} sur ${MAX}, ${meaning}`);
    box.dataset.band = band(note) || '';
    output.value = note == null ? 'Sans note' : `${note}/${MAX}`;
    if (clear) clear.hidden = saved == null;
  }

  const onMark = (e) => {
    if (e.detail.ref !== box.dataset.rate || saving) return;
    saved = e.detail.mark?.rating ?? null;
    if (!pointer && !keyboardTimer) paint(saved);
  };
  if (sync) window.addEventListener('mf:mark', onMark);
  paint(saved);

  async function commit(note) {
    clearTimeout(keyboardTimer);
    keyboardTimer = undefined;
    pending = note;
    if (saving) return;
    saving = true;
    box.dataset.saving = '';
    if (advance) input.disabled = true;
    if (clear) clear.disabled = true;
    // En cas d'ajustements successifs, le dernier choix attend la fin de l'écriture en cours.
    while (pending !== undefined) {
      const next = pending;
      pending = undefined;
      if (next === saved) continue;
      try {
        await save(next);
        saved = next;
      } catch (err) {
        toastError(err);
      }
    }
    if (!pointer && !keyboardTimer) paint(saved);
    saving = false;
    delete box.dataset.saving;
    input.disabled = false;
    if (clear) clear.disabled = false;
  }

  // Les événements input actualisent l'affichage. Une seule écriture suit le relâchement.
  input.addEventListener('input', () => paint(Number(input.value)));
  input.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || pointer) return;
    clearTimeout(keyboardTimer);
    keyboardTimer = undefined;
    const gesture = new AbortController();
    pointer = gesture;
    const finish = (end) => {
      if (end.pointerId !== e.pointerId) return;
      gesture.abort();
      if (end.type === 'pointercancel') {
        pointer = undefined;
        paint(saved);
        return;
      }
      // Le curseur natif peut encore émettre change après pointerup.
      setTimeout(() => {
        if (pointer !== gesture) return;
        pointer = undefined;
        const note = Number(input.value);
        paint(note);
        commit(note);
      }, 0);
    };
    window.addEventListener('pointerup', finish, { signal: gesture.signal });
    window.addEventListener('pointercancel', finish, { signal: gesture.signal });
  });
  input.addEventListener('change', () => {
    if (pointer) return;
    clearTimeout(keyboardTimer);
    keyboardTimer = setTimeout(() => commit(Number(input.value)), 350);
  });
  input.addEventListener('blur', () => {
    if (keyboardTimer) commit(Number(input.value));
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const note = Number(input.value);
      paint(note);
      commit(note);
    }
  });
  clear?.addEventListener('click', () => {
    input.focus({ preventScroll: true });
    paint(null);
    commit(null);
  });
  return () => {
    if (keyboardTimer) commit(Number(input.value));
    pointer?.abort();
    pointer = undefined;
    window.removeEventListener('mf:mark', onMark);
  };
}

export async function saveRating(t, rating) {
  const { mark } = await api.put(`/marks/${t.media}/${t.id}`, { rating });
  setMark(t.ref, mark);
  toast(rating == null ? 'Note retirée.' : `Note enregistrée : ${rating}/${MAX}.`);
}

export function rateButton(ref, mark, full) {
  const value = mark?.rating;
  const label = value == null ? 'Noter' : `Ta note : ${value}/${MAX}`;
  return `<button type="button" class="mark mark-rate${value == null ? '' : ' on'}" data-rate-open="${esc(ref)}" data-band="${band(value) || ''}" aria-haspopup="dialog" aria-label="${esc(label)}" title="${esc(label)}">${value == null ? icon('heart') : `<b>${value}/${MAX}</b>`}${full && value == null ? '<span>Noter</span>' : ''}</button>`;
}

export function openRating(title, value, save, returnFocus) {
  const dialog = document.createElement('dialog');
  const heading = title ? `Noter « ${title} »` : 'Noter ce titre';
  dialog.className = 'pop rate-pop';
  dialog.setAttribute('aria-label', heading);
  dialog.innerHTML = `<div class="pop-box"><header class="pop-head"><h2>${esc(heading)}</h2>
    <button type="button" class="icon-btn rate-close" aria-label="Fermer">${icon('x')}</button></header>
    ${rateControl({ value, removable: true })}</div>`;
  const box = $('.rate', dialog);
  const unbind = bindRating(box, async (note) => {
    await save(note);
    dialog.close();
  }, value, { advance: true });
  const close = () => { if (!box.hasAttribute('data-saving')) dialog.close(); };
  $('.rate-close', dialog).addEventListener('click', close);
  dialog.addEventListener('click', (e) => { if (e.target === dialog) close(); });
  dialog.addEventListener('cancel', (e) => {
    if (box.hasAttribute('data-saving')) e.preventDefault();
  });
  dialog.addEventListener('close', () => {
    unbind();
    dialog.remove();
    const anchor = returnFocus?.();
    if (anchor?.isConnected) anchor.focus({ preventScroll: true });
  });
  document.body.append(dialog);
  dialog.showModal();
  $('input', box).focus();
}

export const titleRating = (t) => rateControl({ value: markFor(t)?.rating, ref: t.ref, removable: true });
