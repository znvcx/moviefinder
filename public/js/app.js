import { api } from './api.js';
import { state, go, TITLE_PATH, titleHref } from './state.js';
import { setRuntimeConfig, cfg } from './config.js';
import { esc, icon, img, $, toastError, debounce, years, transition, wordmark } from './ui.js';
import { bindMarks, ambient } from './components.js';
import * as auth from './views/auth.js';
import * as home from './views/home.js';
import * as results from './views/results.js';
import * as title from './views/title.js';
import * as personView from './views/person.js';
import * as library from './views/library.js';
import * as historyView from './views/history.js';
import * as calibrate from './views/calibrate.js';
import * as welcome from './views/welcome.js';
import * as settings from './views/settings.js';
import * as admin from './views/admin.js';
import * as shared from './views/shared.js';
import * as reset from './views/reset.js';
import * as about from './views/about.js';
import * as changelog from './views/changelog.js';
import * as tonight from './views/tonight.js';
import * as match from './views/match.js';
import * as journal from './views/journal.js';
import * as alertsView from './views/alerts.js';
import * as subscriptions from './views/subscriptions.js';
import { footer } from './footer.js';
import { mountTelemetryAsk } from './telemetry.js';

const UUID = '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})';
const routes = [
  [/^#?\/?$/, home, 'home'],
  [TITLE_PATH, title, ''],
  [/^#\/r\/en-cours$/, results, 'home'],
  [new RegExp(`^#/r/${UUID}$`, 'i'), results, 'home'],
  [/^#\/p\/(\d+)$/, personView, ''],
  [new RegExp(`^#/liste/l/${UUID}$`, 'i'), library, 'liste'],
  [/^#\/liste(?:\/(\w+))?$/, library, 'liste'],
  [/^#\/recherches$/, historyView, 'recherches'],
  [/^#\/calibrer$/, calibrate, 'calibrer'],
  [/^#\/ce-soir$/, tonight, 'soir'],
  [new RegExp(`^#/match/${UUID}$`, 'i'), match, 'soir'],
  [/^#\/journal$/, journal, 'journal'],
  [/^#\/alertes$/, alertsView, ''],
  [/^#\/abonnements$/, subscriptions, ''],
  [/^#\/bienvenue$/, welcome, ''],
  [/^#\/reglages$/, settings, ''],
  [/^#\/admin$/, admin, ''],
  [/^a-propos$/, about, ''],
  [/^changelog$/, changelog, ''],
];
// Pages lisibles sans compte : un partage, un lien de nouveau mot de passe, « À propos », les Change Logs.
// Le troisième champ garde la page dans la coque quand la personne est connectée.
const PUBLIC = [
  [/^#\/partage\/([\w-]{10,40})$/, shared],
  [/^#\/nouveau-mot-de-passe\/([\w-]{10,60})$/, reset],
  [/^a-propos$/, about, true],
  [/^changelog$/, changelog, true],
];

const app = document.getElementById('app');
const base = new URL(document.baseURI);
const pageTitle = document.title;
let cleanup = null;
let currentKey = null;
let renderCount = 0;
let ready = false;

function shell() {
  const me = state.me;
  const initial = esc((me.user.name || '?').trim().charAt(0).toUpperCase());
  app.innerHTML = `
    <a class="skip" href="#view">Aller au contenu</a>
    <header class="top">
      <a class="brand" href="#/" aria-label="${esc(me.instance.name)}, accueil">${wordmark(me.instance.name)}</a>
      <nav class="nav" aria-label="Navigation principale">
        <a href="#/" data-nav="home">Chercher</a>
        <a href="#/ce-soir" data-nav="soir">Ce soir</a>
        <a href="#/liste" data-nav="liste">Ma liste</a>
        <a href="#/journal" data-nav="journal">Journal</a>
        <a href="#/recherches" data-nav="recherches">Mes recherches</a>
      </nav>
      <div class="quick" role="search">
        <label class="sr" for="quick">Aller directement à un titre ou une personne</label>
        <span class="quick-icon">${icon('search')}</span>
        <input id="quick" type="search" placeholder="Un titre, un acteur…" autocomplete="off" spellcheck="false" aria-controls="quick-list" aria-expanded="false">
        <div class="quick-list" id="quick-list" role="listbox" hidden></div>
      </div>
      <a class="icon-btn bell" href="#/alertes" aria-label="Alertes">${icon('bell')}<span class="bell-count" hidden></span></a>
      <div class="menu">
        <button type="button" class="avatar" aria-haspopup="menu" aria-expanded="false" aria-label="Menu du compte">${initial}</button>
        <div class="menu-pop" role="menu" hidden>
          <p class="menu-who">${esc(me.user.name)}<small>${esc(me.user.email)}</small></p>
          <a role="menuitem" href="#/calibrer">${icon('cards')}Affiner mes goûts</a>
          <a role="menuitem" href="#/liste/gouts">${icon('heart')}Mon profil de goût</a>
          <a role="menuitem" href="#/abonnements">${icon('tv')}Mes abonnements</a>
          <a role="menuitem" href="#/reglages">${icon('gear')}Réglages</a>
          <a role="menuitem" href="a-propos">${icon('info')}À propos</a>
          ${me.user.role === 'admin' ? `<a role="menuitem" href="#/admin">${icon('shield')}Administration</a>` : ''}
          ${
            me.user.sso
              ? // Venu du portail : se déconnecter ici ne servirait à rien, le portail reconnecterait aussitôt.
                me.instance.portal
                ? `<a role="menuitem" href="${esc(me.instance.portal)}">${icon('logout')}Portail (déconnexion)</a>`
                : ''
              : `<button type="button" role="menuitem" data-logout>${icon('logout')}Se déconnecter</button>`
          }
        </div>
      </div>
    </header>
    <main id="view" tabindex="-1"></main>
    <nav class="mobile-nav" aria-label="Navigation">
      <a href="#/" data-nav="home">${icon('search')}Chercher</a>
      <a href="#/ce-soir" data-nav="soir">${icon('play')}Ce soir</a>
      <a href="#/liste" data-nav="liste">${icon('bookmark')}Ma liste</a>
      <a href="#/journal" data-nav="journal">${icon('list')}Journal</a>
      <a href="#/recherches" data-nav="recherches">${icon('history')}Recherches</a>
    </nav>
    ${footer()}`;
  shellCleanup?.();
  const ac = new AbortController();
  shellCleanup = () => ac.abort();
  bindShell(ac.signal);
  $('.skip').addEventListener('click', (e) => {
    e.preventDefault();
    $('#view').focus();
  });
  api
    .get('/alerts')
    .then((r) => paintBell(r.unread))
    .catch(() => {});
}

function paintBell(n) {
  const c = $('.bell-count');
  if (!c) return;
  c.hidden = !n;
  c.textContent = n > 9 ? '9+' : String(n);
  c.closest('a').setAttribute('aria-label', n ? `Alertes, ${n} nouvelle${n > 1 ? 's' : ''}` : 'Alertes');
}
window.addEventListener('mf:alerts', (e) => paintBell(e.detail));


let shellCleanup = null;

function bindShell(signal) {
  const btn = $('.avatar');
  const pop = $('.menu-pop');
  const close = () => {
    pop.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
  };
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    pop.hidden = !pop.hidden;
    btn.setAttribute('aria-expanded', String(!pop.hidden));
  });
  document.addEventListener('click', (e) => !e.target.closest('.menu') && close(), { signal });
  document.addEventListener(
    'keydown',
    (e) => {
      // Une fenêtre ouverte par-dessus reçoit Échap en premier, puis rend elle-même le focus au menu.
      if (e.key !== 'Escape' || pop.hidden || $('dialog[open]')) return;
      // Le focus revient au bouton s'il était dans le menu ; ailleurs dans la page, il ne bouge pas.
      const inside = pop.contains(document.activeElement);
      close();
      if (inside) btn.focus();
    },
    { signal }
  );
  pop.addEventListener('click', (e) => e.target.closest('a') && close());
  $('[data-logout]')?.addEventListener('click', async () => {
    await api.post('/auth/logout').catch(() => {});
    state.me = null;
    go('#/');
  });
  bindQuick(signal);
}

function bindQuick(signal) {
  const input = $('#quick');
  const list = $('#quick-list');
  let items = [];
  let active = -1;
  let reqId = 0;
  const show = (on) => {
    list.hidden = !on;
    input.setAttribute('aria-expanded', String(on));
  };
  const setActive = (next) => {
    const options = list.querySelectorAll('.quick-item');
    if (!options.length) return;
    if (active >= 0 && options[active]) {
      options[active].classList.remove('active');
      options[active].setAttribute('aria-selected', 'false');
    }
    active = next;
    if (active >= 0 && options[active]) {
      options[active].classList.add('active');
      options[active].setAttribute('aria-selected', 'true');
    }
  };
  const paint = () => {
    list.innerHTML = items.length
      ? items
          .map(
            (r, i) => `<a role="option" class="quick-item${i === active ? ' active' : ''}" href="${r.media === 'person' ? `#/p/${r.id}` : titleHref(r)}" aria-selected="${i === active}">
          ${r.poster ? `<img src="${img(r.poster, r.media === 'person' ? 'w92' : 'w92')}" alt="" loading="lazy">` : '<span class="quick-ph"></span>'}
          <span><b>${esc(r.title)}</b><small>${r.media === 'person' ? (r.dept === 'Directing' ? 'Réalisation' : 'Interprétation') : `${r.media === 'tv' ? 'Série' : 'Film'} ${esc(years(r))}`}</small></span></a>`
          )
          .join('')
      : '<p class="quick-empty">Rien trouvé sous ce nom.</p>';
  };
  const run = debounce(async () => {
    const q = input.value.trim();
    if (q.length < 2) return show(false);
    const id = reqId;
    try {
      const next = (await api.get(`/quick?q=${encodeURIComponent(q)}`)).results;
      if (id !== reqId) return;
      items = next;
      active = -1;
      paint();
      show(true);
    } catch (err) {
      if (id !== reqId) return;
      toastError(err);
    }
  }, Number(cfg('performance.quickSearchDebounce')) || 220);
  input.addEventListener('input', () => {
    reqId++;
    if (input.value.trim().length < 2) show(false);
    run();
  });
  input.addEventListener('keydown', (e) => {
    if (list.hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!items.length) return;
      e.preventDefault();
      setActive((active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length);
    } else if (e.key === 'Enter') {
      const pick = items[Math.max(0, active)];
      if (pick) {
        e.preventDefault();
        reqId++;
        go(pick.media === 'person' ? `#/p/${pick.id}` : titleHref(pick));
        input.value = '';
        show(false);
      }
    } else if (e.key === 'Escape') show(false);
  });
  list.addEventListener('click', () => {
    reqId++;
    input.value = '';
    show(false);
  });
  document.addEventListener('click', (e) => !e.target.closest('.quick') && show(false), { signal });
}

// ---------------------------------------------------------------- routage

async function route() {
  if (!ready) return;
  const path = location.pathname.slice(base.pathname.length).replace(/\/$/, '');
  let address = path || location.hash || '#/';
  if (address === '#/a-propos' || address === '#/changelog') {
    location.replace(new URL(address.slice(2), base));
    return;
  }
  if (address.startsWith('#/') && TITLE_PATH.test(address.slice(2))) {
    address = address.slice(2);
    history.replaceState(history.state, '', new URL(address, base));
  }
  const pub = PUBLIC.find(([re]) => re.test(address));
  const standalone = pub && !(pub[2] && state.me);
  const found = standalone ? pub : state.me ? routes.find(([re]) => re.test(address)) : [/^/, auth];
  if (!found) return go('#/');
  // Question à l'administrateur, seule à l'écran, tant qu'il n'a pas répondu.
  if (state.me?.telemetryAsk && !standalone) {
    if (currentKey === 'telemetry') return;
    cleanup?.();
    cleanup = null;
    shellCleanup?.();
    shellCleanup = null;
    currentKey = 'telemetry';
    renderCount++;
    ambient(null);
    document.title = state.about.name;
    app.innerHTML = `<div class="tele-brand"><span class="brand">${wordmark(state.about.name)}</span></div><main></main>`;
    window.scrollTo({ top: 0 });
    await mountTelemetryAsk($('main', app), async (answered) => {
      if (answered) state.me = await api.get('/auth/me').catch(() => ({ ...state.me, telemetryAsk: false }));
      else state.me.telemetryAsk = false;
      currentKey = null;
      app.innerHTML = '';
      route();
    });
    return;
  }
  const [re, view, nav] = found;
  const inShell = state.me && !standalone;
  const key = view === auth ? 'auth' : address;
  if (key === currentKey) return;
  cleanup?.();
  cleanup = null;
  currentKey = key;
  const renderId = ++renderCount;
  if (inShell && !$('#view')) shell();
  if (!inShell) {
    shellCleanup?.();
    shellCleanup = null;
  }
  for (const a of document.querySelectorAll('[data-nav]')) {
    if (a.dataset.nav === nav) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  const el = inShell ? $('#view') : app;
  const params = re.exec(address).slice(1);
  const root = document.createElement('div');
  root.className = 'view-root';
  ambient(null);
  await transition(() => {
    if (renderId !== renderCount) return;
    el.replaceChildren(root);
    if (view === title) document.title = `Fiche | ${state.about.name}`;
    else if (view === about || view === changelog) document.title = pageTitle;
    else if (address === '#/') document.title = `${state.about.name} | Trouve un film ou une série à regarder`;
    else document.title = state.about.name;
    window.scrollTo({ top: 0 });
    if (view === title) el.focus({ preventScroll: true });
  });
  if (renderId !== renderCount) return;
  try {
    const dispose = await view.render(root, ...params);
    if (renderId === renderCount) cleanup = dispose || null;
    else dispose?.();
  } catch (err) {
    root.innerHTML = `<div class="empty"><h1>Cette page n'a pas pu s'afficher</h1><p>${esc(err.message)}</p><a class="btn" href="#/">Revenir à l'accueil</a></div>`;
  }
}

// La vue de résultats remplace l'adresse « en cours » par celle de la recherche enregistrée.
window.addEventListener('mf:replace', (e) => {
  currentKey = e.detail;
  history.replaceState(history.state, '', new URL(e.detail, base));
});

for (const event of ['hashchange', 'popstate', 'mf:navigate']) window.addEventListener(event, route);
document.addEventListener('click', (e) => {
  if (!ready || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const link = e.target.closest('a[href]');
  if (!link || link.target || link.hasAttribute('download')) return;
  const href = link.getAttribute('href');
  if (href.startsWith('#/') || TITLE_PATH.test(href)) {
    e.preventDefault();
    go(href);
  }
});
window.addEventListener('mf:signed-out', () => {
  if (!state.me) return;
  state.me = null;
  route();
});
window.addEventListener('mf:me', (e) => {
  state.me = e.detail;
});

document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !e.target.closest('input, textarea, [contenteditable]')) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
    if ($('dialog[open]')) return;
    const field = $('#prompt') || $('#quick');
    if (field) {
      e.preventDefault();
      field.focus();
    }
  }
});

export async function boot() {
  try {
    state.about = await api.get('/about');
    setRuntimeConfig(state.about.config, state.about.configVersion);
  } catch (err) {
    if (base.pathname === location.pathname || TITLE_PATH.test(location.pathname.slice(base.pathname.length))) {
      app.innerHTML = `<div class="empty"><h1>Le serveur ne répond pas</h1><p>${esc(err.message)}</p></div>`;
    }
    return;
  }
  try {
    state.me = await api.get('/auth/me');
    if (state.me?.instance?.config) setRuntimeConfig(state.me.instance.config, state.me.instance.configVersion);
  } catch {
    state.me = null;
  }
  ready = true;
  currentKey = null;
  route();
}

bindMarks();
boot();

// Application installable (PWA) : le service worker ne s'enregistre qu'en contexte sécurisé (HTTPS ou localhost).
if ('serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
