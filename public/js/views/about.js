// À propos : ce que fait l'application, ce qui sort de l'instance, et le générique des crédits.
// Lisible sans compte ; une personne connectée la voit dans la coque habituelle.
import { state } from '../state.js';
import { esc, icon, wordmark } from '../ui.js';
import { footer } from '../footer.js';

const REPO = 'https://github.com/znvcx/moviefinder';

const out = (href, label) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`;

const STEPS = [
  ['Comprendre', "L’IA transforme ta phrase en plan : film ou série, genres, pays, époque, thèmes, personnes citées. Elle propose aussi des titres qu’elle connaît."],
  ['Rassembler', 'Ces titres sont cherchés sur TMDB, avec d’autres trouvés par genre, par thème, par filmographie ou à partir des œuvres que tu cites.'],
  ['Vérifier', 'Les meilleures fiches sont lues en entier. Un titre qui ne respecte pas ta demande, ou que tu as déjà vu ou rejeté, est écarté.'],
  ['Choisir', "L’IA ne peut retenir que des titres de cette liste vérifiée, et dit pour chacun pourquoi il devrait te plaire."],
];

// Qui reçoit quoi. Chaque ligne décrit le code : à tenir à jour avec reco/ et la politique de sécurité du serveur.
const FLOWS = [
  ['Le moteur IA', 'Ta demande et ses affinages, un résumé de tes goûts (titres aimés ou non, genres, thèmes, ta note personnelle), des titres déjà vus, tes plateformes et la limite d’âge du compte, les sujets que tu ne veux pas voir. Ni ton nom ni ton adresse, sauf si tu les écris toi-même.'],
  ['Les autres personnes', 'Rien tant que tu ne t’es pas rendu visible. Ensuite elles voient ton prénom, peuvent choisir avec toi (tes goûts partent alors avec leur demande vers leur moteur IA), et voient ton avis sur les titres qu’elles t’ont conseillés.'],
  ['TMDB', 'Le serveur y cherche des titres et des personnes. Ton navigateur charge les affiches directement chez TMDB, qui voit donc ton adresse IP.'],
  ['YouTube', 'Rien tant que tu ne lances pas une bande-annonce. Le lecteur est alors la version sans cookies.'],
  ['Cette instance', 'Ton compte, tes avis, tes listes et tes recherches sont enregistrés ici. La personne qui l’administre peut sauvegarder toute la base, et donc les lire.'],
];

/** Pour une personne connectée : par où passent ses recherches en ce moment. */
function engineLine() {
  const ai = state.me?.ai;
  if (!ai) return '';
  const text = ai.available
    ? ai.own
      ? 'En ce moment, tes recherches passent par le moteur IA réglé avec ta propre clé.'
      : 'En ce moment, tes recherches passent par le moteur IA de cette instance.'
    : ai.reason === 'own_key'
      ? 'En ce moment, tes recherches sont analysées ici, sans rien envoyer à une IA : ton compte demande ta propre clé pour l’utiliser.'
    : ai.reason === 'none'
      ? 'En ce moment, aucun moteur IA n’est branché : tes recherches sont analysées ici, sans rien envoyer à une IA.'
      : 'La limite d’usage de l’IA est atteinte : pour le moment, tes recherches sont analysées ici, sans rien envoyer à une IA.';
  return `<p class="notice">${text}</p>`;
}

function credits(version) {
  const rows = [
    ['Films, séries et images', out('https://www.themoviedb.org', 'TMDB')],
    ['Où regarder', `${out('https://www.justwatch.com', 'JustWatch')}, par TMDB`],
    ['Bandes-annonces', 'YouTube'],
    ['Titres à l’écran', 'Big Shoulders Display'],
    ['Texte', 'Schibsted Grotesk'],
    ['Serveur', 'Node.js, Express et SQLite'],
    ['Licence', out(`${REPO}/blob/main/LICENSE`, 'MIT, logiciel libre')],
    ...(version ? [['Version', `<a href="changelog">${esc(version)}</a>`]] : []),
  ];
  return `<dl class="credits">${rows.map(([role, name]) => `<div><dt>${role}</dt><dd>${name}</dd></div>`).join('')}</dl>`;
}

export function aboutContent(name, version, signedIn = false) {
  return `<div class="page about">
    <header class="about-head">
      <h1 class="h-page">À propos de ${esc(name)}</h1>
      <p class="lede">Tu décris le film ou la série que tu as envie de voir, avec tes mots. ${esc(name)} cherche des titres qui existent vraiment, vérifie qu’ils correspondent et tient compte de tes goûts.</p>
    </header>

    <section class="about-sec">
      <h2>Ce qui se passe quand tu cherches</h2>
      <ol class="about-steps">${STEPS.map(([t, d]) => `<li><h3>${t}</h3><p>${d}</p></li>`).join('')}</ol>
      <p class="muted small">Sans moteur IA, un analyseur de mots-clés comprend la demande et le classement est calculé.</p>
    </section>

    <section class="about-sec">
      <h2>Ce qui sort d’ici, et vers qui</h2>
      <dl class="about-flows">${FLOWS.map(([who, what]) => `<div><dt>${who}</dt><dd>${what}</dd></div>`).join('')}</dl>
      <p>Aucune publicité, aucun traceur, aucun script venu d’ailleurs. Un lien de partage que tu crées est lisible par toute personne qui le possède, jusqu’à ce que tu l’arrêtes.</p>
      <p>Si la personne qui l’administre l’a accepté, cette instance envoie chaque semaine sa version et son nombre de comptes à ping.zrx.one. Rien sur toi.</p>
      ${signedIn ? engineLine() + '<p><a class="link" href="#/reglages">Télécharger mes données ou supprimer mon compte</a></p>' : ''}
    </section>

    <section class="about-sec about-generic">
      <h2>Générique</h2>
      ${credits(version)}
      <p class="about-tmdb"><span class="foot-tmdb">TMDB</span> Ce produit utilise l’API de TMDB mais n’est ni approuvé ni certifié par TMDB.</p>
    </section>

    <section class="about-sec">
      <h2>Participer</h2>
      <p>Le code est public : tu peux le lire, installer ta propre instance et proposer des changements.</p>
      <div class="about-actions">
        <a class="btn btn-ghost" href="${REPO}" target="_blank" rel="noopener noreferrer">${icon('external')}<span>Lire le code</span></a>
        <a class="btn btn-ghost" href="${REPO}/issues/new?template=bug.yml" target="_blank" rel="noopener noreferrer">Signaler un problème</a>
        <a class="btn btn-ghost" href="${REPO}/issues/new?template=idea.yml" target="_blank" rel="noopener noreferrer">Proposer une idée</a>
      </div>
      <p class="muted small">Une faille de sécurité ? ${out(`${REPO}/security/advisories/new`, 'Signale-la en privé')}.</p>
    </section>
  </div>`;
}

export function render(root) {
  const name = state.about?.name || 'MovieFinder';
  const page = aboutContent(name, state.about?.version, !!state.me);
  // Sans compte, pas de coque : la page apporte son en-tête et son pied de page.
  root.innerHTML = state.me
    ? page
    : `<header class="shared-top"><a class="brand" href="#/">${wordmark(name)}</a></header><main>${page}</main>${footer()}`;
  if (!state.me) window.scrollTo({ top: 0 });
}
