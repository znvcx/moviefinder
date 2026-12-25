// Sur la fiche : avertissements, suivi d'une série, « ce soir », avis anticipé, conseil et journal.
import { api } from './api.js';
import { setMark } from './state.js';
import { esc, icon, $, toast, toastError } from './ui.js';
import { modal } from './components.js';
import { loadMembers } from './people.js';

const STATES = [['', 'Pas commencée'], ['watching', 'En cours'], ['paused', 'En pause'], ['dropped', 'Abandonnée'], ['done', 'Terminée']];
const VERDICTS = { yes: 'Oui, sans doute', maybe: 'Peut-être', no: 'Plutôt pas', unknown: 'Difficile à dire' };
const localDay = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
const frDay = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

export const warnings = (d) =>
  d.warnings?.length ? `<p class="notice">Attention, ce titre évoque : ${esc(d.warnings.join(', ').toLowerCase())}. D'autres sujets peuvent ne pas être signalés.</p>` : '';

const journalList = (entries) => entries.map((e) => `<li>Vu le ${esc(frDay(e.date))}${e.withWho ? `, avec ${esc(e.withWho)}` : ''}</li>`).join('');

export function extras(d) {
  const seasons = d.seasonList?.length ? d.seasonList : [{ n: 1, episodes: 0 }];
  const p = d.progress;
  return `<section class="extras">
    <div class="form-actions">
      <button type="button" class="btn btn-ghost btn-sm" data-x="tonight" aria-pressed="${d.tonight}">${icon('check')}<span>${d.tonight ? 'Prévu ce soir' : 'Je le regarde ce soir'}</span></button>
      <button type="button" class="btn btn-ghost btn-sm" data-x="verdict">${icon('info')}<span>Ça va me plaire ?</span></button>
      <button type="button" class="btn btn-ghost btn-sm" data-x="reco">${icon('send')}<span>Conseiller</span></button>
      <button type="button" class="btn btn-ghost btn-sm" data-x="journal">${icon('history')}<span>Ajouter au journal</span></button>
    </div>
    <div data-verdict aria-live="polite"></div>
    ${
      d.media === 'tv'
        ? `<form class="follow" data-follow-form>
      <label>Où j'en suis <select name="state">${STATES.map(([k, l]) => `<option value="${k}" ${k === (p?.state || '') ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>Saison <select name="season">${seasons.map((s) => `<option value="${s.n}" ${s.n === (p?.season || 1) ? 'selected' : ''}>${s.n}</option>`).join('')}</select></label>
      <label>Épisodes vus <input name="episode" type="number" min="0" max="5000" value="${p?.episode || 0}"></label>
      <button type="button" class="btn btn-lamp btn-sm" data-x="next">${icon('plus')}<span>1 épisode</span></button>
    </form>`
        : ''
    }
    <ul class="extras-journal small muted">${journalList(d.journal || [])}</ul>
  </section>`;
}

export function bindExtras(body, d) {
  const root = $('.extras', body);
  if (!root) return;
  const form = $('[data-follow-form]', root);

  async function save() {
    try {
      if (!form.state.value) await api.del(`/progress/${d.id}`);
      else await api.put(`/progress/${d.id}`, { state: form.state.value, season: Number(form.season.value), episode: Number(form.episode.value) });
      toast('Suivi enregistré.');
    } catch (err) {
      toastError(err);
    }
  }
  form?.addEventListener('submit', (e) => e.preventDefault());
  form?.addEventListener('change', (e) => {
    // Saisir une saison ou un épisode, c'est avoir commencé.
    if (e.target.name !== 'state' && !form.state.value) form.state.value = 'watching';
    if (e.target.name === 'season') form.episode.value = 0;
    save();
  });

  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-x]');
    if (!b) return;
    const action = b.dataset.x;
    if (action === 'next') {
      const season = d.seasonList?.find((s) => s.n === Number(form.season.value));
      let ep = Number(form.episode.value) + 1;
      // Dernier épisode dépassé : on passe à la saison suivante.
      if (season?.episodes && ep > season.episodes && d.seasonList.some((s) => s.n === season.n + 1)) {
        form.season.value = String(season.n + 1);
        ep = 1;
      } else if (season?.episodes) ep = Math.min(ep, season.episodes);
      form.episode.value = ep;
      form.state.value = 'watching';
      b.disabled = true;
      try {
        await save();
      } finally {
        b.disabled = false;
      }
      return;
    }
    if (action === 'tonight') {
      b.disabled = true;
      try {
        const on = b.getAttribute('aria-pressed') !== 'true';
        if (on) await api.put(`/tonight/${d.media}/${d.id}`);
        else await api.del(`/tonight/${d.media}/${d.id}`);
        b.setAttribute('aria-pressed', String(on));
        $('span', b).textContent = on ? 'Prévu ce soir' : 'Je le regarde ce soir';
        if (on) toast('Bonne séance ! Je te demanderai ensuite ce que tu en as pensé.');
      } catch (err) {
        toastError(err);
      } finally {
        b.disabled = false;
      }
    }
    if (action === 'verdict') {
      b.disabled = true;
      const out = $('[data-verdict]', root);
      out.innerHTML = '<p class="muted small">Je compare avec tes goûts…</p>';
      try {
        const v = await api.post(`/verdict/${d.media}/${d.id}`);
        out.innerHTML = `<aside class="why"><p class="why-label">${VERDICTS[v.verdict]}${v.score === null ? '' : ` <span>${v.score} %</span>`}</p>${v.reasons.map((r) => `<p>${esc(r)}</p>`).join('')}</aside>`;
      } catch (err) {
        out.innerHTML = '';
        toastError(err);
      } finally {
        b.disabled = false;
      }
    }
    if (action === 'reco') openReco(d, b);
    if (action === 'journal') openJournal(d, (entry) => $('.extras-journal', root).insertAdjacentHTML('afterbegin', journalList([entry])));
  });
}

async function openReco(d, trigger) {
  if (trigger) trigger.disabled = true;
  let social, members;
  try {
    ({ social, members } = await loadMembers());
  } finally {
    if (trigger) trigger.disabled = false;
  }
  if (!members.length) {
    modal('Conseiller ce titre', `<p class="muted">${social ? "Aucune autre personne de l'instance ne s'est rendue visible pour le moment." : 'Pour conseiller un titre, rends-toi d’abord visible dans tes réglages.'}</p><a class="btn btn-ghost btn-sm" href="#/reglages">Réglages</a>`);
    return;
  }
  const dlg = modal('Conseiller ce titre', `<form class="stack">
    <label class="field"><span>À qui ?</span><select name="to">${members.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('')}</select></label>
    <label class="field"><span>Un mot (facultatif)</span><input name="note" maxlength="300"></label>
    <button class="btn btn-lamp" type="submit">Envoyer</button></form>`);
  $('form', dlg).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const btn = f.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      await api.post('/recos', { media: d.media, id: d.id, to: f.to.value, note: f.note.value });
      dlg.close();
      toast('Conseil envoyé.');
    } catch (err) {
      btn.disabled = false;
      toastError(err);
    }
  });
}

function openJournal(d, onAdd) {
  const dlg = modal('Ajouter au journal', `<form class="stack">
    <label class="field"><span>Date</span><input name="date" type="date" value="${localDay()}" max="${localDay()}" required></label>
    <label class="field"><span>Avec qui (facultatif)</span><input name="withWho" maxlength="120"></label>
    <label class="field"><span>Note (facultative)</span><input name="note" maxlength="500"></label>
    <button class="btn btn-lamp" type="submit">Ajouter</button></form>`);
  $('form', dlg).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const btn = f.querySelector('[type=submit]');
    btn.disabled = true;
    const entry = { date: f.date.value, withWho: f.withWho.value.trim(), note: f.note.value };
    try {
      await api.post('/journal', { media: d.media, id: d.id, ...entry });
      // Un film au journal est un film vu.
      if (d.media === 'movie') {
        const { mark } = await api.put(`/marks/movie/${d.id}`, { seen: true });
        setMark(d.ref, mark);
      }
      onAdd(entry);
      dlg.close();
      toast('Ajouté à ton journal.');
    } catch (err) {
      btn.disabled = false;
      toastError(err);
    }
  });
}
