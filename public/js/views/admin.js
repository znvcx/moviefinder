import { api } from '../api.js';
import { state } from '../state.js';
import { esc, $, nf, timeAgo, toast, toastError, debounce } from '../ui.js';
import { mountEngines } from '../engines.js';
import { regionOptions, languageOptions } from './settings.js';

const plural = (n, one, many = `${one}s`) => (n > 1 ? many : one);
const usd = (v) => `${Number(v || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;

export async function render(el) {
  const data = await api.get('/admin');
  const s = data.settings;
  const st = data.stats;
  el.innerHTML = `<div class="page narrow admin">
    <h1 class="h-page">Administration</h1>
    <p class="admin-stats">
      <span><b>${nf(st.users)}</b> ${plural(st.users, 'compte')}</span><span><b>${nf(st.activeWeek)}</b> ${plural(st.activeWeek, 'actif', 'actifs')} cette semaine</span><span><b>${nf(st.searchesToday)}</b> ${plural(st.searchesToday, 'recherche')} aujourd'hui</span><span><b>${usd(st.month.spend)}</b> d'IA ce mois-ci</span>
    </p>

    <section class="panel" id="tmdb">
      <h2>Base de films (TMDB)</h2>
      <p class="muted">MovieFinder lit les films, séries, affiches et bandes-annonces sur The Movie Database. La clé est gratuite : crée un compte sur themoviedb.org, puis demande une clé dans Paramètres, API.</p>
      ${
        data.tmdb.fromEnv
          ? `<p class="ok-line">Clé fournie par l'environnement du serveur (${esc(data.tmdb.hint)}).</p>`
          : `<form data-form="tmdb" class="stack">
        ${data.tmdb.configured ? `<p class="ok-line">Clé enregistrée (${esc(data.tmdb.hint)}). Saisis-en une autre pour la remplacer.</p>` : '<p class="warn-line">Aucune clé : les recherches ne peuvent pas fonctionner.</p>'}
        <label class="field"><span>Clé API (v3) ou jeton de lecture (v4)</span><input name="key" type="password" autocomplete="off" spellcheck="false" required></label>
        <div class="form-actions"><button class="btn btn-lamp" type="submit">Vérifier et enregistrer</button><a class="link" href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener noreferrer">Obtenir une clé TMDB</a></div>
      </form>`
      }
    </section>

    <section class="panel">
      <h2>Moteurs IA de l'instance</h2>
      <p class="muted">Ils servent à toutes les personnes inscrites qui n'ont pas leur propre clé. Plusieurs moteurs : le moteur par défaut d'abord, les autres prennent le relais en cas de panne. Une recherche fait deux appels (comprendre la demande, puis choisir et argumenter).</p>
      <div data-engines></div>
    </section>

    <section class="panel">
      <h2>Inscriptions et limites</h2>
      <form data-form="settings" class="stack">
        <label class="field"><span>Nom de l'instance</span><input name="instanceName" value="${esc(s.instanceName)}" maxlength="40"></label>
        <label class="check"><input type="checkbox" name="allowRegistration" ${s.allowRegistration ? 'checked' : ''}><span>Tout le monde peut créer un compte</span></label>
        <label class="check"><input type="checkbox" name="userKeys" ${s.userKeys ? 'checked' : ''}><span>Chacun peut brancher sa propre clé IA (sans limite quotidienne)</span></label>
        <div class="field-row">
          <label class="field"><span>Recherches IA par personne et par jour</span><input name="dailyQuota" type="number" min="0" max="10000" value="${s.dailyQuota}"><small>0 = illimité. Au-delà, la recherche continue en mode simple. Les administrateurs n'ont pas de limite.</small></label>
          <label class="field"><span>Budget IA mensuel ($)</span><input name="monthlyBudget" type="number" min="0" step="0.5" value="${s.monthlyBudget}"><small>0 = aucun plafond. Estimation d'après les tarifs connus.</small></label>
        </div>
        <div class="field-row">
          <label class="field"><span>Pays par défaut</span><select name="defaultRegion">${regionOptions(s.defaultRegion)}</select></label>
          <label class="field"><span>Langue des fiches par défaut</span><select name="defaultLanguage">${languageOptions(s.defaultLanguage)}</select></label>
        </div>
        <button class="btn btn-lamp" type="submit">Enregistrer</button>
      </form>
    </section>

    <section class="panel">
      <h2>Comptes</h2>
      <label class="field"><span class="sr">Chercher un compte</span><input type="search" data-user-q placeholder="Chercher par nom ou adresse"></label>
      <div data-users></div>
    </section>
  </div>`;

  const tmdbForm = $('[data-form=tmdb]', el);
  tmdbForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = tmdbForm.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      await api.put('/admin/tmdb', { key: tmdbForm.key.value });
      toast('Clé TMDB vérifiée et enregistrée.', { kind: 'ok' });
      state.about = await api.get('/about');
      state.me = await api.get('/auth/me');
      render(el);
    } catch (err) {
      toastError(err);
      btn.disabled = false;
    }
  });

  $('[data-form=settings]', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      await api.patch('/admin/settings', {
        instanceName: f.instanceName.value,
        allowRegistration: f.allowRegistration.checked,
        userKeys: f.userKeys.checked,
        dailyQuota: Number(f.dailyQuota.value),
        monthlyBudget: Number(f.monthlyBudget.value),
        defaultRegion: f.defaultRegion.value,
        defaultLanguage: f.defaultLanguage.value,
      });
      state.me = await api.get('/auth/me');
      toast('Réglages enregistrés.');
    } catch (err) {
      toastError(err);
    }
  });

  await mountEngines($('[data-engines]', el), { base: '/admin/engines', engines: data.engines, onChange: async () => (state.me = await api.get('/auth/me')) });

  const usersBox = $('[data-users]', el);
  const loadUsers = async (q = '') => {
    const { users } = await api.get(`/admin/users?q=${encodeURIComponent(q)}`);
    usersBox.innerHTML = `<table class="users"><thead><tr><th>Compte</th><th>Activité</th><th>Rôle</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${users
      .map(
        (u) => `<tr data-id="${esc(u.id)}" class="${u.disabled ? 'off' : ''}">
        <td><b>${esc(u.name)}</b><small>${esc(u.email)}</small></td>
        <td><small>${u.searches} recherches, ${u.marks} avis${u.lastSeenAt ? `, vu ${timeAgo(u.lastSeenAt)}` : ''}</small></td>
        <td>${u.role === 'admin' ? 'Admin' : 'Membre'}${u.disabled ? ' (suspendu)' : ''}</td>
        <td><div class="users-actions">${
          u.self
            ? '<small class="muted">Toi</small>'
            : `<button type="button" class="link" data-role="${u.role === 'admin' ? 'user' : 'admin'}">${u.role === 'admin' ? 'Retirer admin' : 'Nommer admin'}</button>
          <button type="button" class="link" data-disable="${u.disabled ? '0' : '1'}">${u.disabled ? 'Réactiver' : 'Suspendre'}</button>
          <button type="button" class="link danger" data-remove>Supprimer</button>`
        }</div></td></tr>`
      )
      .join('')}</tbody></table>`;
  };
  usersBox.addEventListener('click', async (e) => {
    const tr = e.target.closest('[data-id]');
    if (!tr) return;
    const id = tr.dataset.id;
    try {
      const role = e.target.closest('[data-role]');
      const dis = e.target.closest('[data-disable]');
      if (role) await api.patch(`/admin/users/${id}`, { role: role.dataset.role });
      else if (dis) await api.patch(`/admin/users/${id}`, { disabled: dis.dataset.disable === '1' });
      else if (e.target.closest('[data-remove]')) {
        if (!confirm('Supprimer ce compte et toutes ses données ?')) return;
        await api.del(`/admin/users/${id}`);
      } else return;
      loadUsers($('[data-user-q]', el).value);
    } catch (err) {
      toastError(err);
    }
  });
  $('[data-user-q]', el).addEventListener('input', debounce((e) => loadUsers(e.target.value), 250));
  loadUsers();
}
