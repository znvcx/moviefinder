import { api } from './api.js';
import { markFor, setMark } from './state.js';
import { $, $$, esc, icon, toast, toastError } from './ui.js';
import { MAX, band } from './score.js';

export function rateControl({ value = null, ref = '', label = 'Ta note', submit = 'Enregistrer', removable = false } = {}) {
  return `<form class="rate" data-rate="${esc(ref)}" data-band="${band(value) || ''}">
    <div class="rate-head"><span>${esc(label)}</span><output>${value == null ? 'Sans note' : `${value}/10`}</output></div>
    <input type="range" min="0" max="${MAX}" step="1" value="${value ?? 5}" aria-label="${esc(label)}, de 0 à 10">
    <div class="rate-scale" aria-hidden="true"><span>0</span><span>5</span><span>10</span></div>
    <div class="rate-actions"><button type="submit" class="btn btn-lamp btn-sm">${esc(submit)}</button>
      ${removable ? `<button type="button" class="link rate-clear" ${value == null ? 'hidden' : ''}>Retirer ma note</button>` : ''}
    </div>
  </form>`;
}

function paint(form, value, saved = false) {
  const input = $('input', form);
  input.value = value ?? 5;
  input.setAttribute('aria-valuetext', value == null ? 'Sans note' : `${value} sur ${MAX}`);
  form.dataset.band = band(value) || '';
  $('output', form).value = value == null ? 'Sans note' : `${value}/${MAX}`;
  const clear = $('.rate-clear', form);
  if (clear && saved) clear.hidden = value == null;
}

export function bindRating(form, save, value = null, { sync = false } = {}) {
  const input = $('input', form);
  const buttons = $$('button', form);
  let busy = false;
  const onMark = (e) => {
    if (e.detail.ref === form.dataset.rate) paint(form, e.detail.mark?.rating ?? null, true);
  };
  if (sync) window.addEventListener('mf:mark', onMark);
  paint(form, value, true);
  input.addEventListener('input', () => paint(form, Number(input.value)));
  input.addEventListener('pointerup', () => paint(form, Number(input.value)));
  async function commit(value) {
    if (busy) return;
    busy = true;
    const focused = document.activeElement;
    for (const control of [input, ...buttons]) control.disabled = true;
    try {
      await save(value);
    } catch (err) {
      toastError(err);
    } finally {
      busy = false;
      for (const control of [input, ...buttons]) control.disabled = false;
      if (focused === input || buttons.includes(focused)) {
        const next = focused.hidden ? input : focused;
        if (next.isConnected && document.activeElement === document.body) next.focus({ preventScroll: true });
      }
    }
  }
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    commit(Number(input.value));
  });
  $('.rate-clear', form)?.addEventListener('click', () => commit(null));
  return () => window.removeEventListener('mf:mark', onMark);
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
  const form = $('.rate', dialog);
  bindRating(form, async (note) => {
    await save(note);
    dialog.close();
  }, value);
  $('.rate-close', dialog).addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => {
    dialog.remove();
    const anchor = returnFocus?.();
    if (anchor?.isConnected) anchor.focus({ preventScroll: true });
  });
  document.body.append(dialog);
  dialog.showModal();
  $('input', form).focus();
}

export const titleRating = (t) => rateControl({ value: markFor(t)?.rating, ref: t.ref, removable: true });
