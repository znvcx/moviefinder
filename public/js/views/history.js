import { api } from '../api.js';
import { esc, img, icon, $, timeAgo, toastError } from '../ui.js';

export async function render(el) {
  const { searches } = await api.get('/search');
  el.innerHTML = `<div class="page">
    <h1 class="h-page">Mes recherches</h1>
    ${
      searches.length
        ? `<ul class="history">${searches
            .map(
              (s) => `<li data-id="${esc(s.id)}"><a href="#/r/${esc(s.id)}">
          <span class="recent-posters">${s.posters.map((p) => `<img src="${img(p, 'w92')}" alt="" loading="lazy">`).join('')}</span>
          <span class="history-text"><q>${esc(s.prompt)}</q><small>${timeAgo(s.createdAt)}, ${s.count} titre${s.count > 1 ? 's' : ''}${feedback(s.feedback)}</small></span></a>
          <button type="button" class="icon-btn" data-del aria-label="Supprimer cette recherche">${icon('trash')}</button></li>`
            )
            .join('')}</ul>
           <button type="button" class="link danger" data-clear>Effacer tout l'historique</button>`
        : '<div class="empty"><h2>Aucune recherche pour le moment</h2><p>Tes recherches sont gardées ici : tu peux y revenir et les affiner plus tard.</p><a class="btn btn-lamp" href="#/">Faire une recherche</a></div>'
    }
  </div>`;
  el.onclick = async (e) => {
    const del = e.target.closest('[data-del]');
    if (del) {
      const li = del.closest('li');
      del.disabled = true;
      try {
        await api.del(`/search/${li.dataset.id}`);
        li.remove();
      } catch (err) {
        del.disabled = false;
        toastError(err);
      }
    }
    const clear = e.target.closest('[data-clear]');
    if (clear && confirm('Effacer toutes tes recherches ? Tes avis sur les titres sont conservés.')) {
      clear.disabled = true;
      try {
        await api.del('/search');
        render(el);
      } catch (err) {
        clear.disabled = false;
        toastError(err);
      }
    }
  };
  $('a', el)?.focus({ preventScroll: true });
}

/** Ce que la personne a pensé des titres proposés, une fois vus. */
function feedback(f) {
  if (!f?.seen) return '';
  const good = f.loved + f.liked;
  const parts = [good && `${good} aimé${good > 1 ? 's' : ''}`, f.disliked && `${f.disliked} pas aimé${f.disliked > 1 ? 's' : ''}`].filter(Boolean);
  return ` · ${f.seen} vu${f.seen > 1 ? 's' : ''}${parts.length ? ` (${parts.join(', ')})` : ''}`;
}
