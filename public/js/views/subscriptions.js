// Conseiller d'abonnements : lesquels servent vraiment à ce qu'on veut voir.
import { api } from '../api.js';
import { esc } from '../ui.js';

const titles = (p) => p.items.map((t) => `<a class="chip" href="#/t/${t.media}/${t.id}">${esc(t.title)}</a>`).join('');
const n = (count) => `${count} titre${count > 1 ? 's' : ''}`;

export async function render(el) {
  el.innerHTML = '<div class="page narrow"><div class="res-loading" aria-busy="true"></div></div>';
  const d = await api.get('/subscriptions');
  const head = '<h1 class="h-page">Mes abonnements</h1>';
  if (!d.wanted) {
    el.innerHTML = `<div class="page narrow">${head}<div class="empty"><h2>Rien à comparer pour l'instant</h2><p>Ajoute des titres à ta liste « À voir » ou suis une série : je te dirai quels abonnements te servent.</p></div></div>`;
    return;
  }
  el.innerHTML = `<div class="page narrow">${head}
    <p class="muted">D'après ${n(d.wanted)} de ta liste « À voir » et de tes séries commencées. Les offres peuvent changer : vérifie avant de résilier.</p>
    ${
      d.owned.length
        ? `<section class="panel"><h2>Ce que tu paies ou utilises</h2>${d.owned
            .map((p) => `<div class="subs"><h3>${esc(p.name)} <span class="tag">${p.count ? 'à garder' : 'à couper ce mois-ci ?'}</span></h3><p class="muted small">${p.count ? `${n(p.count)} que tu veux voir` : 'Rien de ta liste ni de tes séries en ce moment.'}</p><p class="subs-titles">${titles(p)}</p></div>`)
            .join('')}</section>`
        : '<section class="panel"><p>Coche tes plateformes dans les <a class="link" href="#/reglages">réglages</a> pour savoir lesquelles garder.</p></section>'
    }
    ${d.others.length ? `<section class="panel"><h2>Ce qu'une autre plateforme ajouterait</h2>${d.others.map((p) => `<div class="subs"><h3>${esc(p.name)}</h3><p class="muted small">${n(p.count)} en plus</p><p class="subs-titles">${titles(p)}</p></div>`).join('')}</section>` : ''}
  </div>`;
}
