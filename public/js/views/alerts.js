// Alertes (sorties, arrivées, saisons, conseils reçus) et retour sur les titres conseillés.
import { api } from '../api.js';
import { esc, timeAgo, toastError } from '../ui.js';

const feeling = (m) => {
  if (m?.rating === 2) return 'coup de cœur';
  if (m?.rating === 1) return 'a aimé';
  if (m?.rating === -1) return "n'a pas aimé";
  if (m?.seen) return "l'a vu";
  if (m?.watchlist) return 'compte le voir';
  return 'pas encore de réponse';
};

export async function render(el) {
  const [{ alerts }, { sent }] = await Promise.all([api.get('/alerts'), api.get('/recos')]);
  el.innerHTML = `<div class="page narrow">
    <h1 class="h-page">Alertes</h1>
    ${
      alerts.length
        ? `<ul class="alerts">${alerts.map((a) => `<li class="${a.read ? '' : 'new'}"><a href="${a.link.startsWith('#/') ? esc(a.link) : '#/'}"><span>${esc(a.message)}</span><small>${timeAgo(a.createdAt)}</small></a></li>`).join('')}</ul>`
        : '<div class="empty"><h2>Rien de neuf</h2><p>Tu seras prévenu ici quand un titre de ta liste sort ou arrive sur une de tes plateformes, quand une série suivie a une nouvelle saison, ou quand quelqu’un te conseille un titre.</p></div>'
    }
    ${
      sent.length
        ? `<section class="panel"><h2>Ce que tu as conseillé</h2><ul class="alerts">${sent.map((s) => `<li><a href="#/t/${s.media}/${s.id}"><span><b>${esc(s.title)}</b> à ${esc(s.to)}</span><small>${esc(feeling(s.mark))}</small></a></li>`).join('')}</ul></section>`
        : ''
    }
  </div>`;
  if (alerts.some((a) => !a.read)) {
    try {
      await api.post('/alerts/read');
      window.dispatchEvent(new CustomEvent('mf:alerts', { detail: 0 }));
    } catch (err) {
      toastError(err);
    }
  }
}
