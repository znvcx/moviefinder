// Change Logs : les nouveautés, version par version, tirées de changelog.json (un résumé par commit).
// Lisible sans compte, comme « À propos ».
import { state } from '../state.js';
import { esc, wordmark } from '../ui.js';
import { footer } from '../footer.js';

const day = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

export function changelogContent(releases) {
  const list = releases
    ? releases
        .map(
          (r) => `<section class="log">
        <header>
          <h2>${r.version ? `Version ${esc(r.version)}` : 'Dernières nouveautés'}</h2>
          <time datetime="${esc(r.date)}">${esc(day(r.date))}</time>
        </header>
        <ul>${r.changes.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>
      </section>`
        )
        .join('')
    : '<p class="notice">Impossible de charger les nouveautés pour le moment.</p>';
  return `<div class="page narrow">
    <h1 class="h-page">Change Logs</h1>
    ${list}
  </div>`;
}

export async function render(root) {
  const res = await fetch('changelog.json').catch(() => null);
  const releases = res?.ok ? await res.json().catch(() => null) : null;
  const page = changelogContent(releases);
  // Sans compte, pas de coque : la page apporte son en-tête et son pied de page.
  root.innerHTML = state.me
    ? page
    : `<header class="shared-top"><a class="brand" href="#/">${wordmark(state.about?.name || 'MovieFinder')}</a></header><main>${page}</main>${footer()}`;
  if (!state.me) window.scrollTo({ top: 0 });
}
