import { api } from '../api.js';
import { state } from '../state.js';
import { esc, $, $$, nf, timeAgo, toast, toastError, debounce, icon, appUrl, copyText } from '../ui.js';
import { mountEngines } from '../engines.js';
import { modal } from '../components.js';
import { mountConfigPanel } from './admin-config.js';
import { mountTelemetryCard } from '../telemetry.js';

const plural = (n, one, many = `${one}s`) => (n > 1 ? many : one);
const usd = (v) => `${Number(v || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;

const TABS = [
  ['config', 'Configuration'],
  ['base', 'Base & IA'],
  ['users', 'Comptes'],
  ['usage', 'Consommation'],
  ['backup', 'Sauvegarde'],
  ['participation', 'Participation'],
];

export async function render(el) {
  const data = await api.get('/admin');
  const st = data.stats;
  let activeTab = 'config';
  let cleanupConfig = null;
  // Sauvegarde et restauration redemandent le mot de passe (sauf compte du portail sans mot de passe).
  const pwField = state.me.user.hasPassword ? '<label class="field"><span>Ton mot de passe, pour confirmer</span><input name="password" type="password" autocomplete="current-password" required></label>' : '';

  el.innerHTML = `<div class="page admin admin-wide">
    <h1 class="h-page">Administration</h1>
    <p class="admin-stats">
      <span><b>${nf(st.users)}</b> ${plural(st.users, 'compte')}</span><span><b>${nf(st.activeWeek)}</b> ${plural(st.activeWeek, 'actif', 'actifs')} cette semaine</span><span><b>${nf(st.searchesToday)}</b> ${plural(st.searchesToday, 'recherche')} aujourd'hui</span><span><b>${usd(st.month.spend)}</b> d'IA ce mois-ci</span>
    </p>

    <div class="admin-tabs" role="tablist" aria-label="Sections d’administration">
      ${TABS.map(([id, label]) => `<button type="button" role="tab" class="admin-tab${id === activeTab ? ' on' : ''}" data-admin-tab="${id}" aria-selected="${id === activeTab}">${label}</button>`).join('')}
    </div>

    <div data-tab-panel="config">
      <div data-config-root></div>
    </div>

    <div data-tab-panel="base" hidden>
      <section class="panel" id="tmdb">
        <h2>Base de films (TMDB)</h2>
        <p class="muted">MovieFinder lit les films, séries, affiches et bandes-annonces sur The Movie Database. La clé est gratuite : crée un compte sur themoviedb.org, puis demande une clé dans Paramètres, API.</p>
        ${
          data.tmdb.fromEnv
            ? `<p class="ok-line">Clé fournie par l'environnement du serveur (${esc(data.tmdb.hint)}).</p>`
            : `<form data-form="tmdb" class="stack">
          ${data.tmdb.configured ? `<p class="ok-line">Clé enregistrée (${esc(data.tmdb.hint)}). Saisis-en une autre pour la remplacer.</p>` : '<p class="warn-line">Aucune clé : les recherches ne peuvent pas fonctionner.</p>'}
          <label class="field"><span>Clé API (v3) ou jeton de lecture (v4)</span><input name="key" type="password" autocomplete="off" spellcheck="false" required><small>Les deux fonctionnent : colle celui que TMDB t'affiche.</small></label>
          <div class="form-actions"><button class="btn btn-lamp" type="submit">Vérifier et enregistrer</button><a class="link" href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener noreferrer">Obtenir une clé TMDB</a></div>
        </form>`
        }
      </section>

      <section class="panel">
        <h2>Moteurs IA de l'instance</h2>
        <p class="muted">Ils servent à toutes les personnes inscrites qui n'ont pas leur propre clé, sauf celles à qui tu retires ce droit dans « Comptes ». Plusieurs moteurs : le moteur par défaut d'abord, les autres prennent le relais en cas de panne. Une recherche fait deux appels (comprendre la demande, puis choisir et argumenter).</p>
        <div data-engines></div>
      </section>
    </div>

    <div data-tab-panel="usage" hidden>
      <section class="panel">
        <h2>Consommation IA</h2>
        <p class="muted">Moteurs de l'instance seulement (les clés personnelles ne coûtent rien à l'instance). Coûts estimés d'après les tarifs connus.</p>
        <div data-usage aria-busy="true"></div>
      </section>
    </div>

    <div data-tab-panel="users" hidden>
      <section class="panel">
        <h2>Comptes</h2>
        ${data.env.sso ? '<p class="muted small">La connexion par le portail est active : les personnes du portail ont un compte dès leur première visite. Les comptes classiques (adresse et mot de passe) fonctionnent toujours.</p>' : ''}
        <p class="muted small">Le contrôle parental filtre toutes les listes, fiches et recherches selon l'âge choisi ; les titres sans classification ne sont montrés que s'ils relèvent de l'animation ou du familial.</p>
        <p class="muted small">Clés IA : tu choisis pour chaque membre s'il peut utiliser celles de l'instance. Une clé personnelle, si elle existe, sert toujours en premier.</p>
        <label class="field"><span class="sr">Chercher un compte</span><input type="search" data-user-q placeholder="Chercher par nom ou adresse"></label>
        <div data-users></div>
      </section>
    </div>

    <div data-tab-panel="participation" hidden>
      <section class="panel">
        <h2>Participation aux statistiques</h2>
        <div data-telemetry></div>
      </section>
    </div>

    <div data-tab-panel="backup" hidden>
      <section class="panel">
        <h2>Sauvegarde</h2>
        <p class="muted">Une copie complète de la base : comptes, avis, listes, recherches, réglages. Les clés API y restent chiffrées : pour les relire après une restauration, l'instance doit garder le même secret (APP_SECRET ou fichier .secret).</p>
        <form data-form="backup" class="stack">
          ${pwField}
          <button class="btn btn-ghost" type="submit">${icon('download')}<span>Télécharger une sauvegarde</span></button>
        </form>
        <details class="danger-zone"><summary>Restaurer une sauvegarde</summary>
          <form data-form="restore" class="stack">
            <p>La base actuelle est remplacée par celle du fichier (elle est gardée à côté, dans moviefinder.before-restore.db), puis l'application redémarre. Tout le monde devra peut-être se reconnecter.</p>
            <label class="field"><span>Fichier de sauvegarde (.db)</span><input name="file" type="file" accept=".db,.sqlite,application/octet-stream" required></label>
            ${pwField}
            <button class="btn btn-danger" type="submit">Restaurer et redémarrer</button>
          </form>
        </details>
      </section>
    </div>
  </div>`;

  const switchTab = (tab) => {
    activeTab = tab;
    for (const b of $$('[data-admin-tab]', el)) {
      const on = b.dataset.adminTab === tab;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    }
    for (const p of $$('[data-tab-panel]', el)) {
      p.hidden = p.dataset.tabPanel !== tab;
    }
  };
  for (const b of $$('[data-admin-tab]', el)) {
    b.addEventListener('click', () => switchTab(b.dataset.adminTab));
  }

  mountTelemetryCard($('[data-telemetry]', el));

  cleanupConfig = await mountConfigPanel($('[data-config-root]', el), {
    onSaved: async () => {
      state.me = await api.get('/auth/me');
    },
  });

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

  await mountEngines($('[data-engines]', el), { base: '/admin/engines', engines: data.engines, onChange: async () => (state.me = await api.get('/auth/me')) });

  const usersBox = $('[data-users]', el);
  const loadUsers = async (q = '') => {
    const { users } = await api.get(`/admin/users?q=${encodeURIComponent(q)}`);
    usersBox.innerHTML = `<table class="users"><thead><tr><th>Compte</th><th>Activité</th><th>Rôle</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${users
      .map(
        (u) => `<tr data-id="${esc(u.id)}" class="${u.disabled ? 'off' : ''}">
        <td><b>${esc(u.name)}</b><small>${esc(u.email)}</small></td>
        <td><small>${u.searches} recherches, ${u.marks} avis${u.lastSeenAt ? `, vu ${timeAgo(u.lastSeenAt)}` : ''}</small></td>
        <td>${u.role === 'admin' ? 'Admin' : 'Membre'}${u.disabled ? ' (suspendu)' : ''}${u.sso ? `<small>Portail : ${esc(u.sso)}</small>` : ''}
          ${u.self || u.role === 'admin' ? '' : `<label class="users-age"><span class="sr">Contrôle parental de ${esc(u.name)}</span><select data-age>${AGES.map(([v, l]) => `<option value="${v}" ${String(u.maxAge ?? '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label class="users-age"><span class="sr">Clés IA de ${esc(u.name)}</span><select data-keys><option value="1" ${u.instanceKeys ? 'selected' : ''}>Clés de l'instance autorisées</option><option value="0" ${u.instanceKeys ? '' : 'selected'}>Clé personnelle seulement</option></select></label>`}${u.ownKey ? '<small>A sa propre clé IA</small>' : ''}</td>
        <td><div class="users-actions">${
          u.self
            ? '<small class="muted">Toi</small>'
            : `<button type="button" class="link" data-role="${u.role === 'admin' ? 'user' : 'admin'}">${u.role === 'admin' ? 'Retirer admin' : 'Nommer admin'}</button>
          <button type="button" class="link" data-disable="${u.disabled ? '0' : '1'}">${u.disabled ? 'Réactiver' : 'Suspendre'}</button>
          <button type="button" class="link" data-reset>Lien de mot de passe</button>
          <button type="button" class="link danger" data-remove>Supprimer</button>`
        }</div></td></tr>`
      )
      .join('')}</tbody></table>`;
  };
  usersBox.addEventListener('click', async (e) => {
    const tr = e.target.closest('[data-id]');
    const btn = e.target.closest('button');
    if (!tr || !btn) return;
    const id = tr.dataset.id;
    const role = e.target.closest('[data-role]');
    const dis = e.target.closest('[data-disable]');
    const reset = e.target.closest('[data-reset]');
    const remove = e.target.closest('[data-remove]');
    if (!role && !dis && !reset && !remove) return;
    if (remove && !confirm('Supprimer ce compte et toutes ses données ?')) return;
    btn.disabled = true;
    try {
      if (reset) return await resetLink(id, tr.querySelector('b').textContent);
      if (role) await api.patch(`/admin/users/${id}`, { role: role.dataset.role });
      else if (dis) await api.patch(`/admin/users/${id}`, { disabled: dis.dataset.disable === '1' });
      else if (remove) await api.del(`/admin/users/${id}`);
      loadUsers($('[data-user-q]', el).value);
    } catch (err) {
      toastError(err);
    } finally {
      btn.disabled = false;
    }
  });
  usersBox.addEventListener('change', async (e) => {
    const keys = e.target.closest('[data-keys]');
    if (keys) {
      keys.disabled = true;
      try {
        await api.patch(`/admin/users/${keys.closest('[data-id]').dataset.id}`, { instanceKeys: keys.value === '1' });
        toast(keys.value === '1' ? "Ce compte peut utiliser les clés IA de l'instance." : 'Ce compte ne peut plus utiliser que sa propre clé IA.');
      } catch (err) {
        toastError(err);
        loadUsers($('[data-user-q]', el).value);
      } finally {
        keys.disabled = false;
      }
      return;
    }
    const sel = e.target.closest('[data-age]');
    if (!sel) return;
    sel.disabled = true;
    try {
      await api.patch(`/admin/users/${sel.closest('[data-id]').dataset.id}`, { maxAge: sel.value === '' ? null : Number(sel.value) });
      toast(sel.value === '' ? 'Contrôle parental retiré.' : `Ce compte ne verra plus que des titres conseillés jusqu'à ${sel.value} ans.`);
    } catch (err) {
      toastError(err);
      loadUsers($('[data-user-q]', el).value);
    } finally {
      sel.disabled = false;
    }
  });
  $('[data-user-q]', el).addEventListener('input', debounce((e) => loadUsers(e.target.value), 250));
  loadUsers();
  mountUsage($('[data-usage]', el));

  $('[data-form=backup]', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const res = await fetch('api/admin/backup', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', 'x-moviefinder': '1' },
        body: JSON.stringify({ password: e.target.password?.value || '' }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Erreur ${res.status}`);
      const url = URL.createObjectURL(await res.blob());
      const a = Object.assign(document.createElement('a'), { href: url, download: `moviefinder-${new Date().toISOString().slice(0, 10)}.db` });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      e.target.reset();
    } catch (err) {
      toastError(err);
    } finally {
      btn.disabled = false;
    }
  });

  $('[data-form=restore]', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    const file = e.target.file.files[0];
    if (!file || !confirm('Remplacer toute la base par cette sauvegarde ?')) return;
    const btn = e.target.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const res = await fetch('api/admin/restore', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/octet-stream', 'x-moviefinder': '1', 'x-mf-password': encodeURIComponent(e.target.password?.value || '') },
        body: file,
      });
      const r = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(r.error || `Erreur ${res.status}`);
      toast(`Sauvegarde acceptée (${r.users} comptes). Redémarrage…`, { ms: 8000 });
      const wait = async (n) => {
        await new Promise((ok) => setTimeout(ok, 1500));
        const up = await fetch('api/about').then((x) => x.ok).catch(() => false);
        if (up) location.reload();
        else if (n < 40) wait(n + 1);
        else toast("L'application ne répond pas encore : relance-la si elle ne redémarre pas toute seule.", { kind: 'error', ms: 10000 });
      };
      wait(0);
    } catch (err) {
      toastError(err);
      btn.disabled = false;
    }
  });

  return () => {
    cleanupConfig?.();
  };
}

const AGES = [['', 'Pas de contrôle parental'], ['0', 'Tous publics'], ['6', "Jusqu'à 6 ans"], ['10', "Jusqu'à 10 ans"], ['12', "Jusqu'à 12 ans"], ['14', "Jusqu'à 14 ans"], ['16', "Jusqu'à 16 ans"]];

async function resetLink(id, name) {
  try {
    const r = await api.post(`/admin/users/${id}/reset-link`);
    const url = appUrl(r.path);
    const dlg = modal('Lien de mot de passe', `<p class="muted small">Envoie ce lien à ${esc(name)} (message, e-mail…). Il permet de choisir un nouveau mot de passe, une seule fois, pendant 48 heures. Un nouveau lien annule le précédent.</p>
      <div class="share-row"><input class="share-url" readonly value="${esc(url)}" aria-label="Lien"><button type="button" class="btn btn-lamp btn-sm" data-copy>Copier</button></div>`);
    $('.share-url', dlg).addEventListener('focus', (e) => e.target.select());
    $('[data-copy]', dlg).addEventListener('click', async () => toast((await copyText(url)) ? 'Lien copié.' : 'Sélectionne le lien et copie-le.'));
  } catch (err) {
    toastError(err);
  }
}

// ---------------------------------------------------------------- consommation IA : coût par mois, puis par personne

const monthLabel = (m, style = 'short') => new Date(`${m}-15T00:00:00Z`).toLocaleDateString('fr-FR', { month: style, year: style === 'long' ? 'numeric' : undefined, timeZone: 'UTC' });

async function mountUsage(box, month = '') {
  let data;
  try {
    data = await api.get(`/admin/usage${month ? `?month=${month}` : ''}`);
  } catch (err) {
    box.removeAttribute('aria-busy');
    box.innerHTML = `<p class="muted small">${esc(err.message)}</p>`;
    return;
  }
  box.removeAttribute('aria-busy');
  const max = Math.max(...data.months.map((m) => m.cost), 0.01);
  const total = data.months.reduce((n, m) => n + m.cost, 0);
  const sel = data.months.find((m) => m.month === data.month) || data.months.at(-1);
  box.innerHTML = `${total === 0 ? '<p class="muted small">Aucun appel facturé à l\'instance sur les douze derniers mois.</p>' : ''}
    <figure class="usage-chart"${total === 0 ? ' hidden' : ''}>
      <figcaption class="small muted">Coût estimé par mois, sur douze mois : <b>${usd(total)}</b>. Choisis un mois pour voir le détail par personne.</figcaption>
      <div class="usage-plot">
        ${data.months
          .map(
            (m) => `<button type="button" class="usage-bar${m.month === data.month ? ' on' : ''}" data-month="${m.month}" aria-label="${esc(monthLabel(m.month, 'long'))} : ${usd(m.cost)}, ${m.calls} appels, ${m.searches} recherches" aria-pressed="${m.month === data.month}">
            <span class="usage-col"><span class="usage-fill" style="height:${m.cost ? Math.max(2, (m.cost / max) * 100) : 0}%"></span></span>
            <span class="usage-x">${esc(monthLabel(m.month))}</span></button>`
          )
          .join('')}
        <div class="usage-tip" role="tooltip" hidden></div>
      </div>
    </figure>
    <details class="usage-table"><summary class="small">Voir les chiffres par mois</summary>
      <table class="users"><thead><tr><th>Mois</th><th>Coût</th><th>Appels IA</th><th>Recherches</th></tr></thead><tbody>${data.months
        .map((m) => `<tr><td>${esc(monthLabel(m.month, 'long'))}</td><td>${usd(m.cost)}</td><td>${nf(m.calls)}</td><td>${nf(m.searches)}</td></tr>`)
        .join('')}</tbody></table></details>
    <h3 class="h-small">${esc(monthLabel(sel.month, 'long'))} : ${usd(sel.cost)}, ${nf(sel.calls)} appels</h3>
    ${
      data.people.length
        ? `<table class="users usage-people"><thead><tr><th>Personne</th><th>Recherches</th><th>Avec l'IA de l'instance</th><th>Coût estimé</th></tr></thead><tbody>${data.people
            .map((p) => `<tr><td><b>${esc(p.name)}</b><small>${esc(p.email)}</small></td><td data-label="Recherches">${nf(p.searches)}</td><td data-label="Avec l'IA de l'instance">${nf(p.aiSearches)}</td><td data-label="Coût estimé">${usd(p.cost)}</td></tr>`)
            .join('')}</tbody></table>`
        : '<p class="muted small">Aucune recherche ce mois-là.</p>'
    }`;
  const tip = $('.usage-tip', box);
  const show = (b) => {
    const m = data.months.find((x) => x.month === b.dataset.month);
    tip.replaceChildren();
    const v = document.createElement('b');
    v.textContent = usd(m.cost);
    const l = document.createElement('span');
    l.textContent = `${monthLabel(m.month, 'long')} · ${nf(m.calls)} appels · ${nf(m.searches)} recherches`;
    tip.append(v, l);
    tip.hidden = false;
    const plot = b.parentElement.getBoundingClientRect();
    const r = b.getBoundingClientRect();
    tip.style.left = `${Math.min(Math.max(r.left - plot.left + r.width / 2, 90), plot.width - 90)}px`;
  };
  for (const b of $$('.usage-bar', box)) {
    b.addEventListener('pointerenter', () => show(b));
    b.addEventListener('focus', () => show(b));
    b.addEventListener('pointerleave', () => (tip.hidden = true));
    b.addEventListener('blur', () => (tip.hidden = true));
    b.addEventListener('click', () => mountUsage(box, b.dataset.month));
  }
}
