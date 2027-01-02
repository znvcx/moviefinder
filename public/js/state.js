// État partagé de l'interface.
export const state = {
  about: null, // informations publiques de l'instance (images, inscriptions…)
  me: null, // compte connecté (null sinon)
  config: null, // configuration publique active
  configVersion: 0,
  previewConfig: null, // brouillon prévisualisé par l'administration
  pending: null, // recherche en cours de lancement { prompt, media, parent, mode }
  searchDraft: null, // demande à corriger au prochain affichage de l’accueil
  pitches: new Map(), // ref → argument de la dernière recherche (affiché sur la fiche)
  companions: new Set(), // personnes cochées dans « Avec qui ? »
  marks: new Map(), // ref → marque connue côté client, pour garder les vues synchrones
};

export const TITLE_PATH = /^t\/(movie|tv)\/([1-9]\d{0,9})$/;
export const titleHref = ({ media, id }) => `t/${media}/${id}`;

export const go = (href) => {
  const url = new URL(href, document.baseURI);
  if (url.href !== location.href) history.pushState({ fromApp: true }, '', url);
  window.dispatchEvent(new Event('mf:navigate'));
};

/** Diffuse une marque modifiée à toutes les vues affichées. */
export function setMark(ref, mark) {
  state.marks.set(ref, mark);
  window.dispatchEvent(new CustomEvent('mf:mark', { detail: { ref, mark } }));
}
export const markFor = (item) => (state.marks.has(item.ref) ? state.marks.get(item.ref) : item.mark || null);

/** Remplace l'adresse sans recharger la vue (recherche « en cours » → recherche enregistrée). */
export const replaceHash = (hash) => window.dispatchEvent(new CustomEvent('mf:replace', { detail: hash }));
