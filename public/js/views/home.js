import { api } from '../api.js';
import { state, go, setMark } from '../state.js';
import { cfg } from '../config.js';
import { esc, img, icon, $, genre, runtime, country, vote, toastError } from '../ui.js';
import { loadMembers, companionPicker, bindCompanions, chosen } from '../people.js';
import { row, bindRows, openTrailer, ambient, titleHref, marks } from '../components.js';
import { openRating } from '../rate.js';

const PLACEHOLDERS = [
  'Une romance coréenne récente et originale, où deux amis d’enfance se retrouvent des années plus tard…',
  'Un thriller nordique pas trop violent, avec une enquête dans un village isolé…',
  'Une série courte et drôle à dévorer ce week-end, dans le genre de Fleabag…',
  'Un film de SF qui fait réfléchir, plus Arrival que Star Wars…',
  'Un film d’animation japonais pour toute la famille, pas un Ghibli que tout le monde a vu…',
];

const MOODS = [
  ['Une pépite méconnue', 'Une pépite méconnue, très bien notée mais que peu de gens ont vue'],
  ['Feel-good', 'Un feel-good qui met de bonne humeur, sans être niais'],
  ['Pour frissonner', 'Un film qui fait vraiment peur, plus angoissant que gore'],
  ['Pleurer un bon coup', 'Une histoire bouleversante qui fait pleurer'],
  ['Retourner le cerveau', 'Un scénario retors qui retourne le cerveau, avec un twist'],
  ['Soirée en famille', 'Un film à regarder en famille avec des enfants de 8 à 12 ans, qui plaira aussi aux parents'],
  ['Série courte', 'Une mini-série de moins de 10 épisodes, très bien écrite'],
];

export function startSearch(req) {
  state.pending = req;
  go('#/r/en-cours');
}

export async function render(el, draft) {
  const me = state.me;
  const first = (me.user.name || '').split(' ')[0];
  const titleSuffix = cfg('content.homeTitleSuffix') || "qu'est-ce qu'on regarde ce soir ?";
  const placeholder = cfg('content.searchPlaceholder') || PLACEHOLDERS[0];
  const maxLen = Number(cfg('behavior.maxPromptLength')) || 600;
  const minLen = Number(cfg('behavior.minPromptLength')) || 2;
  const defaultMedia = draft?.media || cfg('behavior.defaultMedia') || 'any';
  const customMoods = Array.isArray(cfg('content.moodSuggestions')) ? cfg('content.moodSuggestions').filter(Boolean) : [];
  const moodsList = customMoods.length ? customMoods.map((label) => [label, label]) : MOODS;
  el.innerHTML = `
    <section class="stage">
      <div class="stage-art" aria-hidden="true"></div>
      <form class="ask" id="ask">
        <h1 class="ask-title">${first ? `${esc(first)}, ${esc(titleSuffix)}` : esc(titleSuffix.charAt(0).toUpperCase() + titleSuffix.slice(1))}</h1>
        <div class="ask-box">
          <label class="sr" for="prompt">Décris ce que tu as envie de voir</label>
          <textarea id="prompt" name="prompt" rows="3" maxlength="${maxLen}" placeholder="${esc(placeholder)}"></textarea>
          <div class="ask-bar">
            <div class="seg" role="radiogroup" aria-label="Type">
              <label><input type="radio" name="media" value="any" ${defaultMedia === 'any' ? 'checked' : ''}><span>Films et séries</span></label>
              <label><input type="radio" name="media" value="movie" ${defaultMedia === 'movie' ? 'checked' : ''}><span>Films</span></label>
              <label><input type="radio" name="media" value="tv" ${defaultMedia === 'tv' ? 'checked' : ''}><span>Séries</span></label>
            </div>
            <button class="btn btn-lamp" type="submit">${icon('search')}<span>Trouver</span></button>
          </div>
        </div>
        <div class="moods" aria-label="Idées de départ">
          ${moodsList.map(([label, text]) => `<button type="button" class="chip" data-mood="${esc(text)}">${esc(label)}</button>`).join('')}
          <button type="button" class="chip chip-lamp" data-surprise>Surprends-moi</button>
        </div>
        <div data-who-box></div>
        <p class="ask-status">${aiStatus(me)}</p>
      </form>
      <div class="feature" hidden></div>
    </section>
    ${!me.instance.tmdb ? noTmdb(me) : ''}
    <div class="home-extra"></div>
    <div class="rows" aria-busy="true">${skeletonRows()}</div>`;

  const form = $('#ask', el);
  const prompt = $('#prompt', el);
  if (draft) prompt.value = draft.prompt;
  let members = [];
  bindCompanions(form);
  loadMembers().then((r) => {
    members = r.members;
    $('[data-who-box]', el).innerHTML = companionPicker(members);
  });
  const submit = () => {
    const text = prompt.value.trim();
    if (text.length < minLen) {
      prompt.focus();
      prompt.classList.add('shake');
      setTimeout(() => prompt.classList.remove('shake'), 500);
      return;
    }
    startSearch({ prompt: text, media: form.media.value, mode: 'new', companions: chosen(members) });
  };
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    submit();
  });
  prompt.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  });
  el.querySelectorAll('[data-mood]').forEach((b) =>
    b.addEventListener('click', () => {
      prompt.value = b.dataset.mood;
      prompt.focus();
      prompt.setSelectionRange(prompt.value.length, prompt.value.length);
    })
  );
  $('[data-surprise]', el).addEventListener('click', () =>
    startSearch({ prompt: "Surprends-moi : un titre que je n'aurais pas trouvé tout seul, qui colle à mes goûts sans ressembler à ce que j'ai déjà vu", media: form.media.value, mode: 'new', companions: chosen(members) })
  );
  let ph = 0;
  const phTimer = setInterval(() => {
    if (document.activeElement === prompt || prompt.value) return;
    ph = (ph + 1) % PLACEHOLDERS.length;
    prompt.placeholder = PLACEHOLDERS[ph];
  }, 6000);
  if (matchMedia('(min-width: 800px)').matches) prompt.focus();
  bindRows(el);

  if (!me.instance.tmdb) {
    $('.rows', el).remove();
    return () => clearInterval(phTimer);
  }
  loadHome(el).catch((err) => {
    $('.rows', el).innerHTML = `<p class="empty-inline">${esc(err.message)}</p>`;
  });
  loadExtras(el).catch(() => {});
  return () => clearInterval(phTimer);
}

function aiStatus(me) {
  if (!me.ai.available) {
    if (me.ai.reason === 'quota') return `Tu as utilisé tes ${me.ai.quota?.limit ?? ''} recherches IA du jour : la recherche continue en mode simple (sans IA) jusqu'à demain.`;
    if (me.ai.reason === 'own_key') return 'La recherche fonctionne en mode simple (sans IA). Pour utiliser l’IA, <a href="#/reglages">ajoute ta propre clé</a>.';
    if (me.ai.reason === 'budget') return "Le budget IA de l'instance est atteint pour ce mois : la recherche fonctionne en mode simple (sans IA).";
    return me.user.role === 'admin'
      ? `Aucun moteur IA n'est branché : la recherche comprend les genres, pays et époques, mais pas les nuances. <a href="#/admin">Brancher un moteur</a>`
      : "Aucun moteur IA n'est branché sur cette instance : la recherche comprend les genres, pays et époques, mais pas les nuances.";
  }
  if (me.ai.quota) {
    const left = Math.max(0, me.ai.quota.limit - me.ai.quota.used);
    return `${left} recherche${left > 1 ? 's' : ''} IA restante${left > 1 ? 's' : ''} aujourd'hui.`;
  }
  return '';
}

function noTmdb(me) {
  return `<section class="callout">
    <h2>La base de films n'est pas encore branchée</h2>
    <p>${me.user.role === 'admin' ? "Saisis une clé API TMDB (gratuite) dans l'administration pour afficher les films, séries, affiches et bandes-annonces." : "Un administrateur doit saisir une clé TMDB pour que l'instance affiche les films et séries."}</p>
    ${me.user.role === 'admin' ? '<a class="btn btn-lamp" href="#/admin">Ouvrir l\'administration</a>' : ''}
  </section>`;
}

const skeletonRows = () =>
  [0, 1].map(() => `<section class="row skeleton"><header class="row-head"><h2>&nbsp;</h2></header><div class="row-track">${'<span class="poster"><span class="poster-frame"></span></span>'.repeat(8)}</div></section>`).join('');

async function loadHome(el) {
  const data = await api.get('/home');
  const rows = $('.rows', el);
  if (!rows) return;
  rows.removeAttribute('aria-busy');
  rows.innerHTML = data.rows.map(row).join('') || '<p class="empty-inline">Rien à afficher pour le moment.</p>';
  if (data.hero) paintFeature(el, data.hero);
}

function paintFeature(el, h) {
  const art = $('.stage-art', el);
  const box = $('.feature', el);
  if (!art || !box) return;
  const bg = img(h.backdrop, 'w1280');
  if (bg) {
    const pre = new Image();
    pre.onload = () => {
      art.style.backgroundImage = `url("${bg}")`;
      art.classList.add('on');
    };
    pre.src = bg;
  }
  ambient(h.backdrop);
  const meta = [h.year, h.media === 'tv' ? (h.seasons ? `${h.seasons} saison${h.seasons > 1 ? 's' : ''}` : 'Série') : runtime(h.runtime), h.countries.map(country).join(', '), h.genres.slice(0, 2).map(genre).join(', ')].filter(Boolean);
  box.innerHTML = `
    <p class="feature-why">${h.reason === 'forYou' ? 'À voir, d’après tes goûts' : 'En ce moment'}</p>
    ${h.logo ? `<img class="feature-logo" src="${img(h.logo, 'w500')}" alt="${esc(h.title)}">` : `<p class="feature-title">${esc(h.title)}</p>`}
    <p class="meta">${meta.map((m) => `<span>${esc(m)}</span>`).join('')}${h.votes > 30 ? `<span class="score">${vote(h.vote)}</span>` : ''}</p>
    ${h.tagline ? `<p class="feature-tagline">${esc(h.tagline)}</p>` : ''}
    <div class="feature-actions">
      ${h.trailer ? `<button type="button" class="btn btn-glass" data-trailer>${icon('play')}<span>Bande-annonce</span></button>` : ''}
      <a class="btn btn-glass" href="${titleHref(h)}">Voir la fiche</a>
      ${marks(h, { set: ['watchlist'], variant: 'compact' })}
    </div>`;
  box.hidden = false;
  $('[data-trailer]', box)?.addEventListener('click', () => openTrailer(h.trailer, h.title));
}

async function loadExtras(el) {
  // Compteurs frais : les avis donnés ailleurs (calibrage, fiches) comptent tout de suite.
  const me = await api.get('/auth/me').catch(() => state.me);
  state.me = me;
  const box = $('.home-extra', el);
  const parts = [];
  // « Alors, ce film ? » : ce qui était prévu il y a quelques heures.
  const { items: pending } = await api.get('/tonight/pending').catch(() => ({ items: [] }));
  for (const t of pending) {
    parts.push(`<div class="ask-after" data-after="${t.media}/${t.id}" data-title="${esc(t.title)}">${t.poster ? `<img src="${img(t.poster, 'w92')}" alt="">` : ''}
      <div><b>Alors, « ${esc(t.title)} » ?</b><div class="ask-after-actions">
        <button type="button" class="chip" data-answer="rate" aria-haspopup="dialog">Noter</button>
        <button type="button" class="chip" data-answer="seen">Vu, sans avis</button>
        <button type="button" class="chip" data-answer="no">Je ne l’ai pas regardé</button>
      </div></div></div>`);
  }
  if (me.counts.rated < 5) {
    // Aucun avis : la grille « qu'as-tu aimé ? » ; quelques-uns déjà : la pile de calibrage pour compléter.
    const fresh = !me.counts.rated;
    parts.push(`<a class="nudge" href="${fresh ? '#/bienvenue' : '#/calibrer'}">
      <span class="nudge-stack" aria-hidden="true">${icon('cards')}</span>
      <span><b>${fresh ? "Dis-nous quels films et séries tu as aimés" : 'Donne ton avis sur quelques titres connus'}</b><small>Une minute suffit : tes suggestions viseront beaucoup plus juste.</small></span>
      ${icon('right')}</a>`);
  }
  const { searches } = await api.get('/search').catch(() => ({ searches: [] }));
  if (searches.length) {
    parts.push(`<div class="recent"><h2>Reprendre</h2><ul>${searches
      .slice(0, 4)
      .map((s) => `<li><a href="#/r/${esc(s.id)}"><span class="recent-posters">${s.posters.slice(0, 3).map((p) => `<img src="${img(p, 'w92')}" alt="" loading="lazy">`).join('')}</span><span class="recent-q">${esc(s.prompt)}</span></a></li>`)
      .join('')}</ul></div>`);
  }
  if (!box) return;
  box.innerHTML = parts.join('');
  box.onclick = async (e) => {
    const b = e.target.closest('[data-answer]');
    if (!b) return;
    const card = b.closest('[data-after]');
    const answer = b.dataset.answer;
    const send = async (rating) => {
      const { mark } = await api.post(`/tonight/${card.dataset.after}`, { answer, rating });
      const [media, id] = card.dataset.after.split('/');
      if (mark) setMark(`${media === 'tv' ? 't' : 'm'}${id}`, mark);
      card.innerHTML = '<div role="status"><b>Noté, merci.</b></div>';
    };
    if (answer === 'rate') {
      openRating(card.dataset.title, null, send, () => b);
      return;
    }
    const buttons = card.querySelectorAll('[data-answer]');
    for (const button of buttons) button.disabled = true;
    try {
      await send();
    } catch (err) {
      for (const button of buttons) button.disabled = false;
      toastError(err);
    }
  };
}

