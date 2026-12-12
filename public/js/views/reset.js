// Nouveau mot de passe, à partir du lien créé par un administrateur.
import { api } from '../api.js';
import { state } from '../state.js';
import { esc, $, wordmark } from '../ui.js';

export async function render(root, token) {
  root.innerHTML = `<div class="auth"><div class="auth-inner auth-single"><form class="auth-card" novalidate aria-busy="true"><p class="brand brand-lg">${wordmark(state.about?.name || 'MovieFinder')}</p></form></div></div>`;
  const form = $('.auth-card', root);
  let who;
  try {
    who = await api.get(`/auth/reset/${encodeURIComponent(token)}`);
  } catch (err) {
    form.removeAttribute('aria-busy');
    form.insertAdjacentHTML('beforeend', `<h1 class="auth-title">Lien expiré</h1><p class="muted">${esc(err.message)}</p><a class="btn btn-ghost" href="#/">Revenir à la connexion</a>`);
    return;
  }
  form.removeAttribute('aria-busy');
  form.insertAdjacentHTML(
    'beforeend',
    `<h1 class="auth-title">Nouveau mot de passe</h1>
    <p class="muted small">Pour le compte de ${esc(who.name)} (${esc(who.email)}). Les autres sessions ouvertes seront déconnectées.</p>
    <input type="email" name="email" value="${esc(who.email)}" autocomplete="username" hidden>
    <label class="field"><span>Mot de passe</span><input name="password" type="password" autocomplete="new-password" minlength="10" required><small>10 caractères au moins.</small></label>
    <label class="field"><span>Encore une fois</span><input name="again" type="password" autocomplete="new-password" minlength="10" required></label>
    <p class="form-error" role="alert" hidden></p>
    <button class="btn btn-lamp btn-block" type="submit">Enregistrer et me connecter</button>`
  );
  const err = $('.form-error', form);
  form.password.focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.hidden = true;
    if (form.password.value !== form.again.value) {
      err.textContent = 'Les deux mots de passe ne sont pas identiques.';
      err.hidden = false;
      return;
    }
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      state.me = await api.post('/auth/reset', { token, password: form.password.value });
      location.hash = '#/';
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
      btn.disabled = false;
    }
  });
}
