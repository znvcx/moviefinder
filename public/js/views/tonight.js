// « Ce soir » : se décider vite. Un titre tiré pour soi, un match à plusieurs, ou un programme.
import { api } from '../api.js';
import { state, go } from '../state.js';
import { esc, img, icon, $, genre, runtime, years, timeAgo, toastError } from '../ui.js';
import { marks, openTrailer, ambient, titleHref } from '../components.js';
import { loadMembers, companionPicker, bindCompanions, chosen } from '../people.js';

const TIMES = [['', 'Peu importe'], ['30', '30 min'], ['60', '1 h'], ['100', '1 h 40'], ['130', '2 h 10']];

export async function render(el) {
  const [{ social, members }, matches] = await Promise.all([loadMembers(), api.get('/match').catch(() => ({ matches: [] }))]);
  el.innerHTML = `<div class="page narrow tonight">
    <h1 class="h-page">Ce soir</h1>
    ${matches.matches.length ? `<ul class="invites">${matches.matches.map((m) => `<li><a class="nudge" href="#/match/${esc(m.id)}"><span class="nudge-stack" aria-hidden="true">${icon('cards')}</span><span><b>Match lancé par ${esc(m.host)}</b><small>${timeAgo(m.createdAt)}</small></span>${icon('right')}</a></li>`).join('')}</ul>` : ''}
    <section class="panel">
      <h2>Qu'est-ce qu'on fait ?</h2>
      ${members.length ? companionPicker(members) : `<p class="muted small">${social ? "Pour choisir à plusieurs, il faut qu'une autre personne de l'instance se rende visible dans ses réglages." : 'Pour choisir à plusieurs, <a class="link" href="#/reglages">rends-toi visible</a> dans tes réglages.'}</p>`}
      <div class="tonight-options">
        <div class="seg" role="radiogroup" aria-label="Type">
          <label><input type="radio" name="media" value="any" checked><span>Peu importe</span></label>
          <label><input type="radio" name="media" value="movie"><span>Film</span></label>
          <label><input type="radio" name="media" value="tv"><span>Série</span></label>
        </div>
        <label class="lib-sort">Temps devant toi <select name="time">${TIMES.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
      </div>
      <div class="form-actions">
        <button type="button" class="btn btn-lamp" data-choose>${icon('play')}<span>Choisis pour moi</span></button>
        ${members.length ? `<button type="button" class="btn btn-ghost" data-match>${icon('cards')}<span>Lancer un match</span></button>` : ''}
      </div>
    </section>
    <div class="choice" aria-live="polite"></div>
    <section class="panel">
      <h2>Composer un programme</h2>
      <p class="muted">Un thème, et tu obtiens une liste dans l'ordre où la regarder.</p>
      <form data-program class="stack">
        <label class="field"><span>Thème</span><input name="theme" maxlength="200" minlength="3" required placeholder="Un cycle Kurosawa, Halloween avec des enfants, les années 90 à Hong Kong…"></label>
        <label class="field"><span>Nombre de titres</span><select name="count">${[3, 5, 7, 10].map((n) => `<option ${n === 5 ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        <button class="btn btn-ghost" type="submit">${icon('listadd')}<span>Composer</span></button>
      </form>
    </section>
  </div>`;

  const box = $('.choice', el);
  const skip = [];
  let trailer = null;
  const options = () => ({ companions: chosen(members), media: $('input[name=media]:checked', el).value, maxMinutes: Number($('select[name=time]', el).value) || null });

  bindCompanions(el);

  async function choose(button) {
    button.disabled = true;
    try {
      const { item } = await api.post('/choose', { ...options(), skip });
      if (!item) {
        box.innerHTML = '<div class="empty"><h2>Plus rien à proposer</h2><p>Essaie avec plus de temps, un autre type de titre, ou décris ton envie depuis « Chercher ».</p></div>';
        return;
      }
      skip.push(item.ref);
      trailer = item.trailer;
      const meta = [item.media === 'tv' ? 'Série' : 'Film', years(item), item.runtime ? `${runtime(item.runtime)}${item.media === 'tv' ? ' par épisode' : ''}` : '', item.genres.slice(0, 3).map(genre).join(', ')].filter(Boolean);
      box.innerHTML = `<article class="choice-card">
        <a class="choice-poster" href="${titleHref(item)}" tabindex="-1" aria-hidden="true">${item.poster ? `<img src="${img(item.poster, 'w342')}" alt="">` : ''}</a>
        <div class="choice-body">
          <h2><a href="${titleHref(item)}">${esc(item.title)}</a></h2>
          <p class="meta">${meta.map((m) => `<span>${esc(m)}</span>`).join('')}</p>
          ${item.pitch ? `<p>${esc(item.pitch)}</p>` : ''}
          <p class="muted small">${esc(item.overview)}</p>
          ${item.onMine.length ? `<p class="small">${icon('check')} Inclus sur ${esc(item.onMine.map((p) => p.name).join(', '))}</p>` : ''}
          <div class="form-actions">
            <button type="button" class="btn btn-lamp btn-sm" data-watch="${item.media}/${item.id}">${icon('check')}<span>Je le regarde</span></button>
            <button type="button" class="btn btn-ghost btn-sm" data-again>${icon('refresh')}<span>Non, un autre</span></button>
            ${item.trailer ? `<button type="button" class="btn btn-ghost btn-sm" data-trailer>${icon('play')}<span>Bande-annonce</span></button>` : ''}
          </div>
          ${marks(item, { set: ['watchlist', 'seen'], variant: 'compact' })}
        </div>
      </article>`;
      if (item.backdrop) ambient(item.backdrop);
      box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } catch (err) {
      toastError(err);
    } finally {
      button.disabled = false;
    }
  }

  el.addEventListener('click', async (e) => {
    const c = e.target.closest('[data-choose], [data-again]');
    if (c) return choose(c);
    if (e.target.closest('[data-trailer]')) openTrailer(trailer);
    const w = e.target.closest('[data-watch]');
    if (w) {
      w.disabled = true;
      try {
        await api.put(`/tonight/${w.dataset.watch}`);
        w.querySelector('span').textContent = 'Bonne séance !';
      } catch (err) {
        w.disabled = false;
        toastError(err);
      }
    }
    const m = e.target.closest('[data-match]');
    if (m) {
      if (!chosen(members).length) return toastError(new Error('Coche au moins une personne.'));
      m.disabled = true;
      try {
        const { id } = await api.post('/match', options());
        go(`#/match/${id}`);
      } catch (err) {
        m.disabled = false;
        toastError(err);
      }
    }
  });

  $('[data-program]', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const btn = f.querySelector('[type=submit]');
    btn.disabled = true;
    btn.querySelector('span').textContent = 'Je compose…';
    try {
      const { list } = await api.post('/program', { theme: f.theme.value, count: Number(f.count.value), media: options().media, companions: options().companions });
      if (state.me) go(`#/liste/l/${list.id}`);
    } catch (err) {
      btn.disabled = false;
      btn.querySelector('span').textContent = 'Composer';
      toastError(err);
    }
  });
}
