// Match à plusieurs : chacun trie les mêmes affiches de son côté ; les titres voulus par tous apparaissent.
import { api } from '../api.js';
import { esc, img, icon, $, years, genre, runtime, toastError } from '../ui.js';
import { ambient, titleHref } from '../components.js';

export async function render(el, id) {
  let alive = true;
  let data = await api.get(`/match/${id}`);
  let shown = null;
  let lastMembers = null;
  let lastWinners = null;
  let voting = false;
  let version = 0;
  el.innerHTML = `<div class="page narrow match">
    <h1 class="h-page">Le match</h1>
    <p class="muted" data-members></p>
    <div data-winners aria-live="polite"></div>
    <div data-card></div>
  </div>`;

  function paint() {
    const membersText = data.members.map((m) => `${m.you ? 'Toi' : m.name} : ${m.done} sur ${data.items.length}`).join(' · ');
    if (membersText !== lastMembers) {
      lastMembers = membersText;
      $('[data-members]', el).textContent = membersText;
    }
    const winnersKey = data.matches.map((t) => t.ref).join(',');
    if (winnersKey !== lastWinners) {
      lastWinners = winnersKey;
      $('[data-winners]', el).innerHTML = data.matches.length
        ? `<section class="match-winners"><h2>Vous êtes d'accord</h2><ul>${data.matches.map((t) => `<li><a href="${titleHref(t)}">${t.poster ? `<img src="${img(t.poster, 'w185')}" alt="">` : ''}<b>${esc(t.title)}</b></a></li>`).join('')}</ul></section>`
        : '';
    }
    const next = data.items.find((i) => !(i.ref in data.mine));
    // La carte en cours n'est pas redessinée pendant que les autres votent.
    if (next && next.ref === shown) return;
    shown = next?.ref || '';
    const box = $('[data-card]', el);
    if (!next) {
      box.innerHTML = `<div class="empty"><h2>Tu as tout trié</h2><p>${data.matches.length ? 'Vos titres communs sont au-dessus.' : "Pas encore de titre commun : cette page se met à jour quand les autres votent."}</p><a class="btn" href="#/ce-soir">Retour à Ce soir</a></div>`;
      return;
    }
    const meta = [next.media === 'tv' ? 'Série' : 'Film', years(next), next.media === 'movie' ? runtime(next.runtime) : '', next.genres.slice(0, 3).map(genre).join(', ')].filter(Boolean);
    box.innerHTML = `<article class="match-card">
      ${next.poster ? `<img src="${img(next.poster, 'w500')}" alt="">` : ''}
      <h2>${esc(next.title)}</h2>
      <p class="meta">${meta.map((m) => `<span>${esc(m)}</span>`).join('')}</p>
      <p class="muted small">${esc(next.overview)}</p>
      <div class="match-buttons">
        <button type="button" class="btn btn-ghost" data-vote="no" data-ref="${esc(next.ref)}">${icon('x')}<span>Non</span></button>
        <button type="button" class="btn btn-lamp" data-vote="yes" data-ref="${esc(next.ref)}">${icon('heart')}<span>Ça me dit</span></button>
      </div>
    </article>`;
    if (next.backdrop) ambient(next.backdrop);
  }

  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-vote]');
    if (!b || voting) return;
    voting = true;
    const buttons = el.querySelectorAll('[data-vote]');
    for (const btn of buttons) btn.disabled = true;
    version++;
    try {
      const nextData = await api.post(`/match/${id}/vote`, { ref: b.dataset.ref, yes: b.dataset.vote === 'yes' });
      version++;
      data = nextData;
      if (alive) paint();
    } catch (err) {
      for (const btn of buttons) btn.disabled = false;
      toastError(err);
    } finally {
      voting = false;
    }
  });

  paint();
  const timer = setInterval(async () => {
    if (document.hidden || voting) return;
    const seq = version;
    try {
      const fresh = await api.get(`/match/${id}`);
      if (!alive || voting || seq !== version) return;
      data = fresh;
      paint();
    } catch {}
  }, 4000);
  return () => {
    alive = false;
    clearInterval(timer);
  };
}
