import { api, ApiError } from '../api.js';
import { state } from '../state.js';
import { esc, $, $$, img, icon, nf, country, toast, toastError, timeAgo, shortDate, copyText } from '../ui.js';
import { mountEngines } from '../engines.js';
import { unzip } from '../unzip.js';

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

const LIMITS = [
  ['animals', 'Animaux maltraités ou qui meurent'],
  ['sexual', 'Violences sexuelles'],
  ['suicide', 'Suicide et automutilation'],
  ['gore', 'Gore et torture'],
  ['children', 'Mort ou maltraitance d’enfant'],
  ['illness', 'Maladie grave'],
  ['sad', 'Fin tragique'],
  ['spiders', 'Araignées'],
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
      ${u.maxAge !== null ? `<p class="notice">${icon('lock')} Contrôle parental : ce compte ne voit que des titres conseillés jusqu'à ${u.maxAge} ans. Seul un administrateur peut le changer.</p>` : ''}
    </section>
    <section class="panel" id="autres">
      <h2>Avec les autres</h2>
      <label class="check"><input type="checkbox" data-social ${u.social ? 'checked' : ''}><span>Me rendre visible pour choisir à plusieurs</span></label>
      <p class="muted small">Les personnes qui ont aussi activé cette option voient ton prénom. Elles peuvent choisir un titre avec toi (tes goûts et les titres que tu as vus sont alors pris en compte et transmis au moteur IA utilisé), te conseiller des titres et voir ce que tu as pensé de ceux qu'elles t'ont conseillés.</p>
    </section>
    <section class="panel" id="notifications" data-mail hidden>
      <h2>Notifications par e-mail</h2>
      <form data-form="mail" class="stack">
        <label class="field"><span>Recevoir mes alertes par e-mail</span>
          <select name="mode">
            <option value="off">Non, seulement dans l'application</option>
            <option value="instant">Oui, dès qu'il y a du nouveau</option>
            <option value="daily">Oui, un résumé par jour</option>
          </select>
          <small data-mail-note></small>
        </label>
        <button class="btn btn-lamp" type="submit">Enregistrer</button>
      </form>
    </section>
    <section class="panel" id="limites">
      <h2>Ce que je ne veux pas voir</h2>
      <p class="muted">Ces sujets sont écartés des suggestions et signalés sur les fiches. C'est une aide, pas une garantie : toutes les fiches ne sont pas renseignées. Tes listes restent entières.</p>
      <form data-form="limits" class="stack">
        ${LIMITS.map(([k, l]) => `<label class="check"><input type="checkbox" name="key" value="${k}" ${u.limits.keys.includes(k) ? 'checked' : ''}><span>${l}</span></label>`).join('')}
        <label class="field"><span>Autres mots-clés</span><input name="words" maxlength="400" value="${esc(u.limits.words.join(', '))}" placeholder="clown, shark, needle"><small>Séparés par des virgules, en anglais de préférence (les thèmes des fiches le sont).</small></label>
        <button class="btn btn-ghost" type="submit">Enregistrer</button>
      </form>
    </section>
    <section class="panel" id="plateformes">
      <h2>Mes plateformes</h2>
      <p class="muted">Coche les services auxquels tu es abonné. Tes recherches pourront s'y limiter (« sur mes plateformes »), les titres qui y sont inclus passent un peu devant, et l'accueil t'en propose une sélection.</p>
      <div data-providers aria-busy="true"></div>
    </section>
    ${
      me.instance.userKeys
        ? `<section class="panel">
      <h2>Ma propre clé IA</h2>
      <p class="muted">${me.ai.instanceKeys ? 'Facultatif.' : "Ton compte n'utilise pas les moteurs IA de l'instance."} Avec ta propre clé (OpenAI, Anthropic, Gemini, Mistral…), tes recherches passent par ton compte chez le fournisseur, sans limite quotidienne. Sinon, ${!me.ai.instanceKeys ? 'la recherche fonctionne en mode simple (sans IA).' : me.ai.available || me.ai.reason !== 'none' ? "les moteurs de l'instance sont utilisés." : "la recherche fonctionne en mode simple (l'instance n'a pas de moteur IA)."}</p>
      <div data-engines></div>
    </section>`
        : ''
    }
    <section class="panel" id="connexion">
      <h2>Connexion</h2>
      ${u.sso ? `<p class="muted">Tu te connectes par le portail${me.instance.portal ? ` (<a class="link" href="${esc(me.instance.portal)}">ouvrir</a>)` : ''}. ${u.hasPassword ? 'Tu as aussi un mot de passe propre à MovieFinder.' : 'Une adresse et un mot de passe te permettraient aussi de te connecter directement, sans le portail.'}</p>` : ''}
      <h3 class="h-small">Adresse e-mail</h3>
      <form data-form="email" class="stack">
        <label class="field"><span>${u.noEmail ? 'Adresse e-mail (aucune pour le moment)' : 'Adresse e-mail'}</span><input name="email" type="email" value="${u.noEmail ? '' : esc(u.email)}" autocomplete="email" maxlength="254" required><small>Elle sert à te connecter et à recevoir tes alertes si tu actives les notifications par e-mail.${u.hasPassword ? ' Tes autres appareils seront déconnectés.' : ''}</small></label>
        ${u.hasPassword ? '<label class="field"><span>Mot de passe actuel</span><input name="current" type="password" autocomplete="current-password" required></label>' : ''}
        <button class="btn btn-ghost" type="submit">Changer l'adresse</button>
      </form>
      <h3 class="h-small">Mot de passe</h3>
      <form data-form="password" class="stack">
        ${u.hasPassword ? '<label class="field"><span>Mot de passe actuel</span><input name="current" type="password" autocomplete="current-password" required></label>' : ''}
        <input type="email" name="username" value="${esc(u.email)}" autocomplete="username" hidden>
        <label class="field"><span>${u.hasPassword ? 'Nouveau mot de passe' : 'Mot de passe'}</span><input name="password" type="password" autocomplete="new-password" minlength="10" maxlength="256" required><small>10 caractères au moins, et pas un mot de passe courant. Une phrase de trois ou quatre mots sans lien entre eux est facile à retenir et difficile à deviner.${u.hasPassword ? ' Tes autres appareils seront déconnectés.' : ''}</small></label>
        <button class="btn btn-ghost" type="submit">${u.hasPassword ? 'Changer le mot de passe' : 'Définir un mot de passe'}</button>
      </form>
      ${
        u.sso
          ? `<details class="link-account"><summary>Tu avais un compte MovieFinder avant le portail ?</summary>
        <form data-form="link" class="stack">
          <p class="small muted">Reprends-le avec son adresse et son mot de passe : il devient ton compte du portail, avec ses avis et ses listes. Ce que tu as fait depuis ton arrivée par le portail y est ajouté.</p>
          <label class="field"><span>Adresse de l'ancien compte</span><input name="email" type="email" autocomplete="off" required></label>
          <label class="field"><span>Son mot de passe</span><input name="password" type="password" autocomplete="off" required></label>
          <button class="btn btn-ghost" type="submit">Reprendre ce compte</button>
        </form>
      </details>`
          : ''
      }
    </section>
    <section class="panel" id="appareils">
      <h2>Appareils connectés</h2>
      <p class="muted">Les navigateurs où ton compte est ouvert. Un appareil que tu ne reconnais pas ? Déconnecte-le, puis change ton mot de passe.</p>
      <div data-sessions aria-busy="true"></div>
    </section>
    <section class="panel" id="stremio">
      <h2>Dans Stremio</h2>
      <p class="muted">Installe MovieFinder comme addon Stremio : tes suggestions « pour toi », ta liste « à voir », tes listes et ta dernière recherche apparaissent en rangées sur l'accueil de Stremio. Sur la fiche d'un titre, deux liens MovieFinder (« à voir », « je l'ai vu ») permettent de donner ton avis sans quitter Stremio. Une envie décrite dans la recherche de Stremio (« un thriller coréen pas trop violent ») est confiée à l'IA, comme ici ; un simple titre est laissé à Stremio et ne coûte rien.</p>
      <p class="muted">Une seule télé pour plusieurs personnes ? Chacun peut ajouter son addon au même compte Stremio : le nom du compte MovieFinder s'affiche sur ses rangées. Connecte Stremio au compte de la télé avant d'installer, ou colle-y ton adresse.</p>
      <label class="check"><input type="checkbox" data-stremio-search ${u.stremioSearch ? 'checked' : ''}><span>Recherche IA dans Stremio</span></label>
      <p class="muted small">Stremio envoie ce que tu tapes à tous les addons installés : si plusieurs personnes gardent cette option sur la même télé, chaque envie lance une recherche par compte. Après un changement, réinstalle l'addon.</p>
      <div data-stremio aria-busy="true"></div>
    </section>
    <section class="panel" id="import">
      <h2>Importer mon historique</h2>
      <p class="muted">Récupère tes notes et ta liste « à voir » d'un autre site. Ce que tu as déjà noté ici n'est jamais modifié.</p>
      <ul class="import-help small muted">
        <li><b>Letterboxd</b> : Settings, Data, Export your data. Dépose le fichier ZIP tel quel (notes, films vus, watchlist, likes et listes).</li>
        <li><b>IMDb</b> : Your Ratings ou Watchlist, menu ⋯, Export. Dépose le fichier CSV.</li>
        <li><b>Autre site</b> (SensCritique, Trakt, un tableur…) : un CSV avec une colonne « titre » et, si possible, « année », « note » et « statut » (vu, à voir).</li>
        <li><b>MovieFinder</b> : le fichier JSON de « Télécharger mes données », d'ici ou d'une autre instance.</li>
      </ul>
      <form data-form="import" class="stack">
        <label class="field"><span>Fichiers</span><input name="files" type="file" accept=".csv,.zip,.json,text/csv,application/zip,application/json" multiple required></label>
        <button class="btn btn-lamp" type="submit">${icon('upload')}<span>Importer</span></button>
      </form>
      <div class="import-progress" data-import hidden></div>
    </section>
    <section class="panel">
      <h2>Mes données</h2>
      <p class="muted">Télécharge tout ce que l'instance sait de toi : avis, listes, recherches.</p>
      <a class="btn btn-ghost" href="api/me/export" download>${icon('download')}<span>Télécharger mes données (JSON)</span></a>
      <details class="danger-zone"><summary>Supprimer mon compte</summary>
        <form data-form="delete" class="stack">
          <p>Ton compte, tes avis, tes listes et tes recherches seront effacés définitivement.${u.sso ? ' Si tu reviens par le portail, un compte neuf et vide sera créé.' : ''}</p>
          ${u.hasPassword ? '<label class="field"><span>Mot de passe</span><input name="password" type="password" autocomplete="current-password" required></label>' : '<label class="check"><input type="checkbox" name="confirm" required><span>Je veux supprimer mon compte et tout ce qu’il contient.</span></label>'}
          <button class="btn btn-danger" type="submit">Supprimer définitivement</button>
        </form>
      </details>
    </section>
  </div>`;

  $('[data-social]', el).addEventListener('change', async (e) => {
    const box = e.target;
    box.disabled = true;
    try {
      state.me = await api.patch('/me', { social: box.checked });
      toast(box.checked ? 'Tu es visible pour les personnes qui ont aussi activé cette option.' : 'Tu n’es plus visible.');
    } catch (err) {
      box.checked = !box.checked;
      toastError(err);
    } finally {
      box.disabled = false;
    }
  });
  $('[data-stremio-search]', el).addEventListener('change', async (e) => {
    const box = e.target;
    box.disabled = true;
    try {
      state.me = await api.patch('/me', { stremioSearch: box.checked });
      toast(`Recherche IA ${box.checked ? 'activée' : 'coupée'}. Réinstalle l'addon pour mettre Stremio à jour.`);
    } catch (err) {
      box.checked = !box.checked;
      toastError(err);
    } finally {
      box.disabled = false;
    }
  });
  // Notifications par e-mail : la section n'apparaît que si l'instance sait en envoyer (ou si la personne en reçoit déjà).
  const mailBox = $('[data-mail]', el);
  const mailForm = $('[data-form=mail]', el);
  api
    .get('/me/mail')
    .then((m) => {
      if (!m.available && m.mode === 'off') return;
      mailBox.hidden = false;
      mailForm.mode.value = m.mode;
      $('[data-mail-note]', el).textContent = `Les messages partent à ${m.email}. La première fois, un lien de confirmation t'est envoyé. Chaque e-mail permet aussi de se désinscrire.${m.available ? '' : " L'envoi est actuellement suspendu sur cette instance."}`;
    })
    .catch(() => {});
  mailForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = mailForm.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const r = await api.put('/me/mail', { mode: mailForm.mode.value });
      if (r.pending) {
        mailForm.mode.value = r.mode;
        toast(`Un e-mail de confirmation vient de partir à ${r.email}. Ouvre son lien pour activer les notifications.`);
      } else toast('Enregistré.');
    } catch (err) {
      toastError(err);
    } finally {
      btn.disabled = false;
    }
  });
  $('[data-form=limits]', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const btn = f.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const keys = $$('input[name=key]:checked', f).map((i) => i.value);
      state.me = await api.patch('/me', { limits: { keys, words: f.words.value.split(',') } });
      toast('Enregistré.');
    } catch (err) {
      toastError(err);
    } finally {
      btn.disabled = false;
    }
  });
  el.querySelector('[data-form=profile]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const btn = f.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const before = state.me.user.region;
      state.me = await api.patch('/me', { name: f.name.value, region: f.region.value, language: f.language.value });
      toast('Profil enregistré.');
      // Les plateformes dépendent du pays.
      if (state.me.user.region !== before) mountProviders($('[data-providers]', el));
    } catch (err) {
      toastError(err);
    } finally {
      btn.disabled = false;
    }
  });
  el.querySelector('[data-form=password]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const btn = f.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const r = await api.post('/me/password', { current: f.current?.value, password: f.password.value });
      f.reset();
      toast(r.revoked ? `Mot de passe changé. ${r.revoked} autre(s) session(s) déconnectée(s).` : 'Mot de passe enregistré.');
      if (!state.me.user.hasPassword) {
        state.me = await api.get('/auth/me');
        render(el);
      }
    } catch (err) {
      toastError(err);
    } finally {
      btn.disabled = false;
    }
  });
  $('[data-form=email]', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const btn = f.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const r = await api.post('/me/email', { email: f.email.value, current: f.current?.value });
      state.me = r;
      toast(r.revoked ? `Adresse changée. ${r.revoked} autre(s) appareil(s) déconnecté(s).` : 'Adresse changée.');
      render(el);
    } catch (err) {
      toastError(err);
    } finally {
      btn.disabled = false;
    }
  });
  $('[data-form=link]', el)?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    if (!confirm('Reprendre ce compte ? Le compte actuel du portail y sera fondu.')) return;
    const btn = f.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      state.me = await api.post('/me/link', { email: f.email.value, password: f.password.value });
      toast(`Compte repris : bon retour, ${state.me.user.name}.`);
      location.reload();
    } catch (err) {
      toastError(err);
      btn.disabled = false;
    }
  });
  mountSessions($('[data-sessions]', el));
  el.querySelector('[data-form=delete]').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!confirm('Supprimer ton compte pour de bon ?')) return;
    const btn = e.target.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      await api.del('/me', e.target.password ? { password: e.target.password.value } : { confirm: e.target.confirm.checked });
      location.hash = '#/';
      location.reload();
    } catch (err) {
      toastError(err);
      btn.disabled = false;
    }
  });
  mountProviders($('[data-providers]', el));
  mountStremio($('[data-stremio]', el));
  $('[data-form=import]', el).addEventListener('submit', (e) => {
    e.preventDefault();
    runImport(e.target, $('[data-import]', el));
  });
  const box = $('[data-engines]', el);
  if (box) {
    const { engines } = await api.get('/me/engines');
    await mountEngines(box, { base: '/me/engines', engines, onChange: async () => (state.me = await api.get('/auth/me')) });
  }
}

// ---------------------------------------------------------------- appareils connectés

async function mountSessions(box) {
  let sessions;
  try {
    ({ sessions } = await api.get('/me/sessions'));
  } catch (err) {
    box.removeAttribute('aria-busy');
    box.innerHTML = `<p class="muted small">${esc(err.message)}</p>`;
    return;
  }
  box.removeAttribute('aria-busy');
  const others = sessions.filter((s) => !s.current).length;
  box.innerHTML = `<ul class="sessions">${sessions
    .map(
      (s) => `<li data-id="${s.id}">
        <span class="sessions-icon" aria-hidden="true">${icon('tv')}</span>
        <span class="sessions-text"><b>${esc(s.device)}${s.current ? ' <em>cet appareil</em>' : ''}</b>
        <small>${s.portal ? 'Par le portail · ' : ''}actif ${esc(timeAgo(s.lastUsedAt))} · connecté le ${esc(shortDate(s.createdAt.replace(' ', 'T') + 'Z'))}</small></span>
        ${s.current ? '' : '<button type="button" class="link danger" data-out>Déconnecter</button>'}
      </li>`
    )
    .join('')}</ul>
    ${others > 1 ? `<button type="button" class="btn btn-ghost btn-sm" data-out-all>Déconnecter les ${others} autres appareils</button>` : ''}`;
  box.onclick = async (e) => {
      const one = e.target.closest('[data-out]');
      const all = e.target.closest('[data-out-all]');
      const btn = one || all;
      if (!btn) return;
      btn.disabled = true;
      try {
        if (one) await api.del(`/me/sessions/${one.closest('[data-id]').dataset.id}`);
        else await api.del('/me/sessions');
        toast(one ? 'Appareil déconnecté.' : 'Autres appareils déconnectés.');
      } catch (err) {
        toastError(err);
      }
      mountSessions(box);
  };
}

// ---------------------------------------------------------------- addon Stremio

async function mountStremio(box, action) {
  let data;
  try {
    data = action ? await action() : await api.get('/me/stremio');
  } catch (err) {
    toastError(err);
    if (action) {
      $$('button:disabled', box).forEach((b) => (b.disabled = false));
      return;
    }
    // Lecture impossible : on ne sait pas si l'addon est actif, et activer renouvellerait l'adresse. On propose de relire.
    box.removeAttribute('aria-busy');
    box.innerHTML = `<button type="button" class="btn btn-ghost" data-retry><span>Réessayer</span></button>`;
    $('[data-retry]', box).onclick = (e) => {
      e.currentTarget.disabled = true;
      mountStremio(box);
    };
    return;
  }
  box.removeAttribute('aria-busy');
  if (!data.url) {
    box.innerHTML = `<button type="button" class="btn btn-lamp" data-on>${icon('tv')}<span>Activer l'addon Stremio</span></button>`;
    $('[data-on]', box).onclick = (e) => {
      e.currentTarget.disabled = true;
      mountStremio(box, () => api.post('/me/stremio'));
    };
    return;
  }
  const url = data.url;
  const local = /^http:\/\/(localhost|127\.0\.0\.1)([:/]|$)/.test(url);
  box.innerHTML = `
    <div class="stack">
      <div class="form-actions">
        <a class="btn btn-lamp" href="${esc(url.replace(/^https?:\/\//, 'stremio://'))}">${icon('tv')}<span>Installer dans Stremio</span></a>
        <a class="btn btn-ghost" href="https://web.stremio.com/#/addons?addon=${encodeURIComponent(url)}" target="_blank" rel="noopener noreferrer">${icon('external')}<span>Stremio Web</span></a>
      </div>
      <p class="muted small">Le bouton ouvre l'application Stremio de cet appareil. Installé une fois, l'addon suit ton compte Stremio sur tes autres appareils (télé, téléphone). Sinon, colle l'adresse ci-dessous dans la recherche d'addons de Stremio.</p>
      <p class="small" data-used>${data.usedAt ? `${icon('check')} Stremio est passé ${esc(timeAgo(data.usedAt))}.` : '<span class="muted">Stremio ne s’est pas encore connecté avec cette adresse.</span>'}</p>
      <div class="share-row"><input class="share-url" readonly value="${esc(url)}" aria-label="Adresse de l'addon"><button type="button" class="btn btn-ghost btn-sm" data-copy>Copier</button></div>
      ${url.startsWith('http:') && !local ? '<p class="notice">Stremio n’accepte que les adresses en https : ouvre MovieFinder par son adresse sécurisée pour installer l’addon.</p>' : ''}
      <p class="muted small">Cette adresse donne accès à tes suggestions et lance des recherches IA en ton nom : garde-la pour toi. Une nouvelle liste apparaît dans Stremio quand tu réinstalles l'addon.</p>
      <div class="form-actions">
        <button type="button" class="link" data-renew>Changer d'adresse</button>
        <button type="button" class="link danger" data-off>Désactiver</button>
      </div>
    </div>`;
  const input = $('.share-url', box);
  input.addEventListener('focus', () => input.select());
  $('[data-copy]', box).onclick = async () => {
    if (await copyText(url)) toast('Adresse copiée.');
    else {
      input.focus();
      toast("Sélectionne l'adresse et copie-la.");
    }
  };
  $('[data-renew]', box).onclick = (e) => {
    if (confirm("Changer d'adresse ? L'addon déjà installé dans Stremio cessera de fonctionner : il faudra le réinstaller.")) {
      e.currentTarget.disabled = true;
      mountStremio(box, () => api.post('/me/stremio'));
    }
  };
  $('[data-off]', box).onclick = (e) => {
    if (confirm("Désactiver l'addon ? Stremio n'affichera plus tes suggestions.")) {
      e.currentTarget.disabled = true;
      mountStremio(box, () => api.del('/me/stremio'));
    }
  };
}

// ---------------------------------------------------------------- plateformes

async function mountProviders(box) {
  box.setAttribute('aria-busy', 'true');
  let data;
  try {
    data = await api.get('/providers');
  } catch (err) {
    box.removeAttribute('aria-busy');
    box.innerHTML = `<p class="muted small">${esc(err.message)}</p>`;
    return;
  }
  box.removeAttribute('aria-busy');
  // Les déclinaisons (« avec pub », « via Amazon ») encombrent la liste : on les cache, sauf si déjà cochées.
  const main = data.providers.filter((p) => p.mine || !/channel|with ads/i.test(p.name));
  const top = main.slice(0, 18);
  const rest = main.slice(18);
  const tile = (p) => `<label class="prov-pick" title="${esc(p.name)}"><input type="checkbox" value="${p.id}" ${p.mine ? 'checked' : ''}><span>${p.logo ? `<img src="${img(p.logo, 'w92')}" alt="" loading="lazy">` : ''}<b>${esc(p.name)}</b></span></label>`;
  box.innerHTML = `<p class="small muted">Offres en ${esc(country(data.region))}.</p>
    <div class="prov-grid">${top.map(tile).join('')}</div>
    ${rest.length ? `<details class="prov-more"><summary>Autres services (${rest.length})</summary><div class="prov-grid">${rest.map(tile).join('')}</div></details>` : ''}
    <p class="small muted" data-prov-status></p>`;
  const status = $('[data-prov-status]', box);
  const count = () => {
    const n = $$('input:checked', box).length;
    status.textContent = n ? `${n} plateforme${n > 1 ? 's' : ''} choisie${n > 1 ? 's' : ''}.` : 'Aucune plateforme choisie.';
  };
  count();
  box.onchange = async (e) => {
    const cb = e.target.closest('input[type=checkbox]');
    if (!cb) return;
    const ids = $$('input:checked', box).map((i) => Number(i.value));
    cb.disabled = true;
    status.textContent = 'Enregistrement…';
    try {
      state.me = await api.patch('/me', { providers: ids });
    } catch (err) {
      cb.checked = !cb.checked;
      toastError(err);
    } finally {
      cb.disabled = false;
      count();
    }
  };
}

// ---------------------------------------------------------------- import

// Fichiers utiles d'une archive Letterboxd (le reste : critiques, commentaires, profil).
const KEEP = (name) => /\.csv$/i.test(name) && !/^deleted\//i.test(name) && (/(^|\/)(watched|ratings|diary|watchlist)\.csv$/i.test(name) || /^likes\/films\.csv$/i.test(name) || /^lists\//i.test(name));

async function readPicked(fileList) {
  const out = [];
  for (const f of fileList) {
    if (/\.zip$/i.test(f.name)) out.push(...(await unzip(await f.arrayBuffer(), KEEP)));
    else out.push({ name: f.name, text: await f.text() });
  }
  return out;
}

async function runImport(form, box) {
  const btn = form.querySelector('[type=submit]');
  btn.disabled = true;
  box.hidden = false;
  box.innerHTML = '<p>Lecture des fichiers…</p>';
  try {
    const files = await readPicked(form.files.files);
    if (!files.length) throw new Error('Aucun fichier utile dans cette archive.');
    const size = files.reduce((n, f) => n + f.text.length, 0);
    if (size > 11_000_000) throw new Error('Fichiers trop gros (11 Mo au plus) : importe-les en plusieurs fois.');
    let total = 0;
    await api.stream('/me/import', { files }, (ev) => {
      if (ev.type === 'parsed') {
        total = ev.total;
        box.innerHTML = `<p>${nf(total)} titre${total > 1 ? 's' : ''} à retrouver sur TMDB…</p><progress max="${total}" value="0"></progress>`;
      } else if (ev.type === 'progress') {
        const bar = $('progress', box);
        if (bar) bar.value = ev.done;
      } else if (ev.type === 'error') throw new ApiError(500, ev.message);
      else if (ev.type === 'done') {
        state.me = ev.me;
        const st = ev.stats;
        const bits = [
          st.rated && `${nf(st.rated)} avis`,
          st.seen && `${nf(st.seen)} titres vus sans avis`,
          st.watchlist && `${nf(st.watchlist)} titres à voir`,
          st.lists && `${nf(st.lists)} liste${st.lists > 1 ? 's' : ''} (${nf(st.listItems)} titres)`,
        ].filter(Boolean);
        box.innerHTML = `<p class="ok-line">${bits.length ? `Importé : ${bits.join(', ')}.` : 'Rien de nouveau à importer.'}${st.kept ? ` ${nf(st.kept)} titre${st.kept > 1 ? 's' : ''} déjà dans tes avis, laissé${st.kept > 1 ? 's' : ''} tel${st.kept > 1 ? 's' : ''} quel${st.kept > 1 ? 's' : ''}.` : ''}</p>
          ${ev.missingCount ? `<details><summary>${nf(ev.missingCount)} titre${ev.missingCount > 1 ? 's' : ''} introuvable${ev.missingCount > 1 ? 's' : ''} sur TMDB</summary><p class="small muted">${ev.missing.map(esc).join(' · ')}${ev.missingCount > ev.missing.length ? ' …' : ''}</p></details>` : ''}
          <p><a class="link" href="#/liste/gouts">Voir mon profil de goût</a></p>`;
        form.reset();
      }
    });
  } catch (err) {
    box.innerHTML = `<p class="form-error">${esc(err.message)}</p>`;
  } finally {
    btn.disabled = false;
  }
}
