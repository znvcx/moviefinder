// Journal des séances et bilan de l'année.
import { api } from '../api.js';
import { esc, img, icon, $, country, nf, toastError } from '../ui.js';
import { poster } from '../components.js';

const monthName = (i, style = 'long') => new Date(Date.UTC(2000, i, 15)).toLocaleDateString('fr-FR', { month: style });
const day = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });

export async function render(el) {
  let year = '';
  async function load() {
    const data = await api.get(`/journal${year ? `?year=${year}` : ''}`);
    year = data.year;
    const r = data.recap;
    const max = Math.max(1, ...r.months);
    const figure = (n, label) => `<div><b>${nf(n)}</b><span>${label}</span></div>`;
    el.innerHTML = `<div class="page narrow journal">
      <h1 class="h-page">Journal</h1>
      ${data.years.length > 1 ? `<label class="lib-sort">Année <select name="year">${data.years.map((y) => `<option ${y === year ? 'selected' : ''}>${esc(y)}</option>`).join('')}</select></label>` : ''}
      ${
        data.entries.length
          ? `<section class="panel recap">
          <h2>Ton année ${esc(year)}</h2>
          <div class="recap-figures">${figure(r.sessions, 'séances')}${figure(r.movies, 'films')}${figure(r.shows, 'séries')}${figure(r.movieHours, 'heures de films')}</div>
          <div class="recap-months" role="img" aria-label="Séances par mois : ${r.months.map((n, i) => `${monthName(i)} ${n}`).join(', ')}">${r.months.map((n, i) => `<span title="${monthName(i)} : ${n}"><i style="height:${Math.round((n / max) * 100)}%"></i><small>${monthName(i, 'narrow')}</small></span>`).join('')}</div>
          ${r.genres.length ? `<p class="small"><b>Genres :</b> ${esc(r.genres.map((g) => `${g.label} (${g.n})`).join(', '))}</p>` : ''}
          ${r.countries.length ? `<p class="small"><b>Pays :</b> ${esc(r.countries.map((c) => `${country(c.code)} (${c.n})`).join(', '))}</p>` : ''}
          ${r.favorites.length ? `<h3 class="h-small">Tes coups de cœur de l'année</h3><div class="grid">${r.favorites.map((f) => poster(f)).join('')}</div>` : ''}
        </section>
        <ol class="entries">${data.entries
          .map(
            (e) => `<li><a href="#/t/${e.media}/${e.tmdbId}">${e.poster ? `<img src="${img(e.poster, 'w92')}" alt="" loading="lazy">` : '<span class="quick-ph"></span>'}
            <span><b>${esc(e.title)}</b><small>${esc(day(e.date))}${e.withWho ? `, avec ${esc(e.withWho)}` : ''}</small>${e.note ? `<q>${esc(e.note)}</q>` : ''}</span></a>
            <button type="button" class="icon-btn" data-del="${e.id}" aria-label="Retirer cette séance">${icon('trash')}</button></li>`
          )
          .join('')}</ol>`
          : '<div class="empty"><h2>Ton journal est vide</h2><p>Ajoute une séance depuis la fiche d’un titre, ou touche « Je le regarde ce soir » : on te demandera ensuite ce que tu en as pensé.</p><a class="btn btn-lamp" href="#/ce-soir">Choisir quoi regarder</a></div>'
      }
    </div>`;
    $('select[name=year]', el)?.addEventListener('change', (e) => {
      year = e.target.value;
      load().catch(toastError);
    });
  }
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-del]');
    if (!b || !confirm('Retirer cette séance du journal ?')) return;
    b.disabled = true;
    try {
      await api.del(`/journal/${b.dataset.del}`);
      await load();
    } catch (err) {
      b.disabled = false;
      toastError(err);
    }
  });
  await load();
}
