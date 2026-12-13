// « Avec qui ? » : les personnes de l'instance avec qui regarder. Le choix reste le temps de la visite.
import { api } from './api.js';
import { state } from './state.js';
import { esc, $$ } from './ui.js';

export const loadMembers = () => api.get('/members').catch(() => ({ social: false, members: [] }));

/** Puces à cocher ; rien si personne n'est disponible. */
export function companionPicker(members) {
  if (!members.length) return '';
  return `<div class="who" role="group" aria-label="Avec qui regardes-tu ?"><span class="who-label">Avec qui ?</span>
    ${members.map((m) => `<button type="button" class="chip who-chip" data-who="${esc(m.id)}" aria-pressed="${state.companions.has(m.id)}">${esc(m.name)}</button>`).join('')}</div>`;
}

export function bindCompanions(root) {
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-who]');
    if (!b) return;
    const id = b.dataset.who;
    if (state.companions.has(id)) state.companions.delete(id);
    else state.companions.add(id);
    for (const x of $$(`[data-who="${CSS.escape(id)}"]`, root)) x.setAttribute('aria-pressed', String(state.companions.has(id)));
  });
}

/** Les personnes cochées qui sont toujours disponibles. */
export const chosen = (members) => members.map((m) => m.id).filter((id) => state.companions.has(id));
