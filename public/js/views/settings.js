import { api } from '../api.js';
import { state } from '../state.js';
import { esc, $, country, toast, toastError } from '../ui.js';
import { mountEngines } from '../engines.js';

export const REGIONS = ['FR', 'BE', 'CH', 'LU', 'MC', 'CA', 'US', 'GB', 'IE', 'DE', 'AT', 'ES', 'PT', 'IT', 'NL', 'DK', 'SE', 'NO', 'FI', 'PL', 'CZ', 'BR', 'MX', 'AR', 'JP', 'KR', 'IN', 'AU', 'NZ', 'MA', 'TN', 'SN', 'CI'];
export const LANGUAGES = [
  ['fr-FR', 'Français'],
  ['fr-CA', 'Français (Canada)'],
  ['en-US', 'Anglais'],
  ['es-ES', 'Espagnol'],
  ['de-DE', 'Allemand'],
  ['it-IT', 'Italien'],
  ['pt-BR', 'Portugais (Brésil)'],
];

export const regionOptions = (sel) =>
  REGIONS.map((r) => [r, country(r)])
    .sort((a, b) => a[1].localeCompare(b[1], 'fr'))
    .map(([r, n]) => `<option value="${r}" ${r === sel ? 'selected' : ''}>${esc(n)}</option>`)
    .join('');
export const languageOptions = (sel) => LANGUAGES.map(([k, n]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(n)}</option>`).join('');

export async function render(el) {
  const me = state.me;
  const u = me.user;
  el.innerHTML = `<div class="page narrow">
    <h1 class="h-page">Réglages</h1>
    <section class="panel">
      <h2>Profil</h2>
      <form data-form="profile" class="stack">
        <label class="field"><span>Prénom ou pseudo</span><input name="name" value="${esc(u.name)}" maxlength="40" required></label>
        <div class="field-row">
          <label class="field"><span>Pays</span><select name="region">${regionOptions(u.region)}</select><small>Pour savoir où regarder chaque titre (plateformes, location).</small></label>
          <label class="field"><span>Langue des fiches</span><select name="language">${languageOptions(u.language)}</select><small>Titres et résumés venant de TMDB.</small></label>
        </div>
        <button class="btn btn-lamp" type="submit">Enregistrer</button>
      </form>
    </section>
    ${
      me.instance.userKeys
        ? `<section class="panel">
      <h2>Ma propre clé IA</h2>
      <p class="muted">Facultatif. Avec ta propre clé (OpenAI, Anthropic, Gemini, Mistral…), tes recherches passent par ton compte chez le fournisseur, sans limite quotidienne. Sinon, ${me.ai.available || me.ai.reason !== 'none' ? "les moteurs de l'instance sont utilisés." : "la recherche fonctionne en mode simple (l'instance n'a pas de moteur IA)."}</p>
      <div data-engines></div>
    </section>`
        : ''
    }
    <section class="panel">
      <h2>Mot de passe</h2>
      <form data-form="password" class="stack">
        <label class="field"><span>Mot de passe actuel</span><input name="current" type="password" autocomplete="current-password" required></label>
        <label class="field"><span>Nouveau mot de passe</span><input name="password" type="password" autocomplete="new-password" minlength="10" required><small>10 caractères au moins. Tes autres sessions seront déconnectées.</small></label>
        <button class="btn btn-ghost" type="submit">Changer le mot de passe</button>
      </form>
    </section>
    <section class="panel">
      <h2>Mes données</h2>
      <p class="muted">Télécharge tout ce que l'instance sait de toi : avis, listes, recherches.</p>
      <a class="btn btn-ghost" href="api/me/export" download>Télécharger mes données (JSON)</a>
      <details class="danger-zone"><summary>Supprimer mon compte</summary>
        <form data-form="delete" class="stack">
          <p>Ton compte, tes avis, tes listes et tes recherches seront effacés définitivement.</p>
          <label class="field"><span>Mot de passe</span><input name="password" type="password" autocomplete="current-password" required></label>
          <button class="btn btn-danger" type="submit">Supprimer définitivement</button>
        </form>
      </details>
    </section>
  </div>`;

  el.querySelector('[data-form=profile]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      state.me = await api.patch('/me', { name: f.name.value, region: f.region.value, language: f.language.value });
      toast('Profil enregistré.');
    } catch (err) {
      toastError(err);
    }
  });
  el.querySelector('[data-form=password]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      const r = await api.post('/me/password', { current: f.current.value, password: f.password.value });
      f.reset();
      toast(r.revoked ? `Mot de passe changé. ${r.revoked} autre(s) session(s) déconnectée(s).` : 'Mot de passe changé.');
    } catch (err) {
      toastError(err);
    }
  });
  el.querySelector('[data-form=delete]').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!confirm('Supprimer ton compte pour de bon ?')) return;
    try {
      await api.del('/me', { password: e.target.password.value });
      location.hash = '#/';
      location.reload();
    } catch (err) {
      toastError(err);
    }
  });
  const box = $('[data-engines]', el);
  if (box) {
    const { engines } = await api.get('/me/engines');
    await mountEngines(box, { base: '/me/engines', engines, onChange: async () => (state.me = await api.get('/auth/me')) });
  }
}
