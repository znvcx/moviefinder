// Pied de page commun : présentation, liens, mention TMDB et numéro de version.
import { state } from './state.js';
import { esc, wordmark } from './ui.js';

const REPO = 'https://github.com/znvcx/moviefinder';

const out = (href, label) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`;

export function footer() {
  const name = state.me?.instance.name || state.about?.name || 'MovieFinder';
  const version = state.about?.version;
  return `<footer class="foot">
    <div class="foot-top">
      <div class="foot-brand">
        <a class="brand" href="#/">${wordmark(name)}</a>
        <p>Décris ce que tu as envie de voir, on le trouve.</p>
      </div>
      <nav class="foot-nav" aria-label="Pied de page">
        <div>
          <h2>Découvrir</h2>
          <ul>
            <li><a href="#/a-propos">À propos</a></li>
            <li><a href="#/changelog">Change Logs</a></li>
          </ul>
        </div>
        <div>
          <h2>Participer</h2>
          <ul>
            <li>${out(REPO, 'Code source')}</li>
            <li>${out(`${REPO}/issues/new?template=bug.yml`, 'Signaler un problème')}</li>
            <li>${out(`${REPO}/issues/new?template=idea.yml`, 'Proposer une idée')}</li>
          </ul>
        </div>
      </nav>
    </div>
    <div class="foot-bottom">
      <p><span class="foot-tmdb">TMDB</span> Les données et images des films proviennent de TMDB. Ce produit utilise l'API de TMDB mais n'est ni approuvé ni certifié par TMDB.</p>
      ${version ? `<a class="foot-version" href="#/changelog" aria-label="Version ${esc(version)}, voir les Change Logs">v${esc(version)}</a>` : ''}
    </div>
  </footer>`;
}
