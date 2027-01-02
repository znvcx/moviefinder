import { api, ApiError } from '../api.js';
import { state, go, replaceHash, markFor } from '../state.js';
import { esc, img, icon, $, $$, genre, country, runtime, nf } from '../ui.js';
import { marks, meter, openTrailer, ambient, titleHref, openShare } from '../components.js';
import { startSearch } from './home.js';

const STEPS = [
  ['understand', 'Je lis ta demande'],
  ['gather', 'Je fouille la base TMDB'],
  ['verify', 'Je vérifie chaque fiche'],
  ['curate', "Je choisis et j'explique"],
];

let offMark = null;

export async function render(el, id, req) {
  let alive = true;
  let controller = null;
  if (id) {
    el.innerHTML = '<div class="res"><div class="res-loading" aria-busy="true"></div></div>';
    try {
      const search = await api.get(`/search/${id}`);
      if (alive) paint(el, search);
    } catch (err) {
      el.innerHTML = `<div class="empty"><h1>Recherche introuvable</h1><p>${esc(err.message)}</p><a class="btn" href="#/">Faire une nouvelle recherche</a></div>`;
    }
    return () => {
      alive = false;
      offMark?.();
    };
  }

  if (!req) {
    go('#/');
    return;
  }
  controller = new AbortController();
  el.innerHTML = `<div class="res">
      <header class="res-head">
        <ol class="thread">${(req.thread || []).map((t) => `<li><q>${esc(t)}</q></li>`).join('')}${req.mode !== 'more' ? `<li class="now"><q>${esc(req.prompt)}</q></li>` : ''}</ol>
        <p class="res-summary" hidden></p>
        <ul class="chips" hidden></ul>
      </header>
      ${leader()}
      <div class="res-warn" hidden></div>
    </div>`;
  const setStep = (step) => {
    const idx = STEPS.findIndex(([k]) => k === step);
    $$('.leader-steps li', el).forEach((li, i) => {
      li.classList.toggle('done', i < idx);
      li.classList.toggle('active', i === idx);
    });
    const num = $('.leader-num', el);
    if (num) num.textContent = String(STEPS.length - idx);
    const detail = $('.leader-detail', el);
    if (detail && step !== 'gather') detail.textContent = '';
  };
  let finished = false;
  (async () => {
    try {
      await api.stream(
        '/search',
        { prompt: req.prompt, media: req.media, parent: req.parent, mode: req.mode, companions: req.companions },
        (ev) => {
          if (!alive) return;
          if (ev.type === 'step') setStep(ev.step);
          else if (ev.type === 'intent') {
            const s = $('.res-summary', el);
            s.textContent = ev.intent.summary;
            s.hidden = !ev.intent.summary;
            const chips = $('.chips', el);
            chips.innerHTML = ev.chips.map((c) => `<li class="chip chip-static chip-${c.kind}">${esc(c.label)}</li>`).join('');
            chips.hidden = !ev.chips.length;
          } else if (ev.type === 'gathered') {
            $('.leader-detail', el).textContent = `${nf(ev.count)} titres trouvés${ev.aiProposed ? `, dont ${ev.aiVerified} des ${ev.aiProposed} idées de l'IA vérifiées sur TMDB` : ''}.`;
          } else if (ev.type === 'progress' && ev.step === 'verify') {
            $('.leader-detail', el).textContent = `${ev.done} fiches complètes lues sur ${ev.total}.`;
          } else if (ev.type === 'warning') {
            const w = $('.res-warn', el);
            w.textContent = ev.message;
            w.hidden = false;
          } else if (ev.type === 'done') {
            finished = true;
            state.me = ev.me;
            replaceHash(`#/r/${ev.search.id}`);
            paint(el, ev.search, { fresh: true });
          } else if (ev.type === 'error') {
            finished = true;
            throw new ApiError(ev.status, ev.message);
          }
        },
        controller.signal
      );
      if (alive && !finished) throw new ApiError(0, 'La connexion a été interrompue avant la fin de la recherche.');
    } catch (err) {
      if (err.name === 'AbortError' || !alive) return;
      $('.leader', el)?.remove();
      el.querySelector('.res').insertAdjacentHTML(
        'beforeend',
        `<div class="empty"><h2>La recherche n'a pas abouti</h2><p>${esc(err.message)}</p><button class="btn btn-lamp" type="button" data-retry>Réessayer</button>
          ${req.mode === 'new' ? '<button class="btn" type="button" data-edit-search>Modifier ma demande</button>' : ''}</div>`
      );
      $('[data-retry]', el).addEventListener('click', () => startSearch(req), { once: true });
      $('[data-edit-search]', el)?.addEventListener('click', () => {
        state.searchDraft = { prompt: req.prompt, media: req.media };
        go('#/');
      });
    }
  })();
  return () => {
    alive = false;
    controller?.abort();
    offMark?.();
  };
}

function leader() {
  return `<div class="leader" role="status" aria-live="polite">
    <div class="leader-dial" aria-hidden="true"><span class="leader-sweep"></span><span class="leader-cross"></span><span class="leader-num">4</span></div>
    <div>
      <ol class="leader-steps">${STEPS.map(([k, label]) => `<li data-step="${k}">${icon('check')}<span>${label}</span></li>`).join('')}</ol>
      <p class="leader-detail"></p>
    </div>
  </div>`;
}

function metaOf(it) {
  return [
    it.media === 'tv' ? (it.seasons ? `Série, ${it.seasons} saison${it.seasons > 1 ? 's' : ''}` : 'Série') : 'Film',
    it.year ? String(it.year) : '',
    it.media === 'movie' ? runtime(it.runtime) : '',
    (it.countries || []).slice(0, 2).map(country).join(', '),
    (it.genres || []).slice(0, 3).map(genre).join(', '),
  ].filter(Boolean);
}

function pick(it, i) {
  const credits = [it.directors?.length ? `${it.media === 'tv' ? 'Créée par' : 'De'} ${it.directors.join(', ')}` : '', it.cast?.length ? `avec ${it.cast.join(', ')}` : ''].filter(Boolean).join(', ');
  const feature = i === 0 && it.backdrop;
  return `<article class="pick${feature ? ' pick-feature' : ''}" data-ref="${esc(it.ref)}" data-backdrop="${esc(it.backdrop || '')}" style="--i:${i}">
    ${feature ? `<div class="pick-art" aria-hidden="true" style="background-image:url('${img(it.backdrop, 'w1280')}')"></div>` : ''}
    <a class="pick-poster" href="${titleHref(it)}" data-poster tabindex="-1" aria-hidden="true">${it.poster ? `<img src="${img(it.poster, feature ? 'w500' : 'w342')}" alt="" loading="${i < 3 ? 'eager' : 'lazy'}">` : ''}</a>
    <div class="pick-body">
      <div class="pick-head">
        ${it.hook ? `<p class="pick-hook">${esc(it.hook)}</p>` : ''}
        <h2 class="pick-title"><a href="${titleHref(it)}">${esc(it.title)}</a></h2>
        ${it.originalTitle && it.originalTitle !== it.title ? `<p class="pick-original" lang="">${esc(it.originalTitle)}</p>` : ''}
        <p class="meta">${metaOf(it).map((m) => `<span>${esc(m)}</span>`).join('')}</p>
      </div>
      ${it.pitch ? `<p class="pick-pitch">${esc(it.pitch)}</p>` : ''}
      ${credits ? `<p class="pick-credits">${esc(credits)}</p>` : ''}
      ${it.onMine?.length ? `<p class="pick-mine">${it.onMine.map((p) => `<span class="pick-prov">${p.logo ? `<img src="${img(p.logo, 'w92')}" alt="">` : ''}${esc(p.name)}</span>`).join('')}<small>dans ton abonnement</small></p>` : ''}
      <div class="pick-foot">
        ${meter(it.score, 'Correspondance avec ta demande')}
        ${it.trailer ? `<button type="button" class="btn btn-ghost btn-sm" data-trailer="${esc(it.trailer)}" data-name="${esc(it.title)}">${icon('play')}<span>Bande-annonce</span></button>` : ''}
        ${marks(it, { set: ['watchlist', 'seen', 'rate'], variant: 'compact' })}
      </div>
    </div>
  </article>`;
}

const NOTES = {
  quota: "Tu as utilisé tes recherches IA du jour : celle-ci a été faite en mode simple, sans IA.",
  budget: "Le budget IA de l'instance est atteint pour ce mois : recherche faite en mode simple.",
  no_services: 'Tu n’as pas encore choisi tes plateformes : la recherche a porté sur tout le catalogue. <a href="#/reglages">Choisir mes plateformes</a>',
  unknown_platform: 'Plateforme inconnue dans ton pays : la recherche a porté sur tout le catalogue.',
};

/** Bilan, une fois les titres vus : la recherche avait-elle vu juste ? */
function verdict(items) {
  const rated = items.map((i) => markFor(i)).filter((m) => m && (m.seen || m.rating !== null));
  if (!rated.length) return '';
  const notes = rated.map((m) => m.rating).filter((r) => r != null);
  const average = notes.length ? new Intl.NumberFormat('fr', { maximumFractionDigits: 1 }).format(notes.reduce((sum, r) => sum + r, 0) / notes.length) : null;
  return `Tu as vu ${rated.length} de ces titres${average == null ? '' : `, avec une moyenne de ${average}/10`}.`;
}

function paint(el, s, { fresh = false } = {}) {
  for (const it of s.items) state.pitches.set(it.ref, { pitch: it.pitch, hook: it.hook, score: it.score });
  const canEditChips = !!s.engine;
  const last = s.thread.length - 1;
  el.innerHTML = `<div class="res${fresh ? ' fresh' : ''}">
    <header class="res-head">
      <h1 class="sr">Résultats de la recherche</h1>
      <ol class="thread">${s.thread.map((t, i) => `<li class="${i === last ? 'now' : ''}">${i === last ? `<q>${esc(t.prompt)}</q>` : `<a href="#/r/${esc(t.id)}"><q>${esc(t.prompt)}</q></a>`}</li>`).join('')}</ol>
      ${s.intent.summary ? `<p class="res-summary">${esc(s.intent.summary)}</p>` : ''}
      ${s.chips.length ? `<ul class="chips" aria-label="Critères compris">${s.chips.map((c) => `<li class="chip chip-static chip-${c.kind}">${esc(c.label)}${canEditChips ? `<button type="button" class="chip-x" data-drop="${esc(c.label)}" aria-label="Retirer le critère ${esc(c.label)}">${icon('x')}</button>` : ''}</li>`).join('')}</ul>` : ''}
    </header>
    ${s.group?.length ? `<p class="res-summary">Choisi pour toi et ${esc(s.group.map((g) => g.name).join(', '))}.</p>` : ''}
    <div class="res-tools"><p class="res-verdict" data-verdict>${esc(verdict(s.items))}</p><button type="button" class="btn btn-ghost btn-sm" data-share>${icon('share')}<span>Partager</span></button></div>
    ${s.notes.filter((n) => NOTES[n]).map((n) => `<p class="res-warn">${NOTES[n]}</p>`).join('')}
    ${s.intro ? `<p class="res-intro">${esc(s.intro)}</p>` : ''}
    ${
      s.items.length
        ? `<div class="res-list">${s.items.map(pick).join('')}</div>`
        : `<div class="empty"><h2>Aucun titre ne passe tous les critères</h2><p>Essaie d'assouplir une contrainte (l'époque, le pays ou le genre), ou décris l'histoire autrement.</p></div>`
    }
    <form class="refine" autocomplete="off">
      <label for="refine" class="refine-label">Pas tout à fait ça ? Précise.</label>
      <div class="refine-box">
        <input id="refine" name="refine" required minlength="2" maxlength="400" placeholder="Plus léger, sans violence, seulement des films, plus récent…">
        <button class="btn btn-lamp" type="submit">${icon('send')}<span>Affiner</span></button>
      </div>
      <div class="refine-chips">
        ${s.followups.map((f) => `<button type="button" class="chip" data-follow="${esc(f)}">${esc(f)}</button>`).join('')}
        <button type="button" class="chip chip-lamp" data-more>${icon('refresh')}Autres idées</button>
      </div>
    </form>
    ${footer(s)}
  </div>`;

  const first = s.items.find((i) => i.backdrop);
  if (first) ambient(first.backdrop);
  // Survoler ou parcourir un titre au clavier éclaire la salle à ses couleurs.
  for (const card of $$('.pick', el)) {
    const light = () => card.dataset.backdrop && ambient(card.dataset.backdrop);
    card.addEventListener('pointerenter', light);
    card.addEventListener('focusin', light);
  }
  el.addEventListener('click', (e) => {
    const t = e.target.closest('[data-trailer]');
    if (t) openTrailer(t.dataset.trailer, t.dataset.name);
    const f = e.target.closest('[data-follow]');
    if (f) refine(s, f.dataset.follow);
    const d = e.target.closest('[data-drop]');
    if (d) refine(s, `Retire ce critère : ${d.dataset.drop}`);
    const shareBtn = e.target.closest('[data-share]');
    if (shareBtn) openShare('search', s.id, { trigger: shareBtn });
    if (e.target.closest('[data-more]')) startSearch({ mode: 'more', parent: s.id, prompt: '', thread: s.thread.map((t) => t.prompt) });
  });
  // Le bilan suit les avis donnés depuis cette page.
  const onMark = () => {
    const v = $('[data-verdict]', el);
    if (v) v.textContent = verdict(s.items);
  };
  offMark?.();
  window.addEventListener('mf:mark', onMark);
  offMark = () => window.removeEventListener('mf:mark', onMark);
  $('.refine', el).addEventListener('submit', (e) => {
    e.preventDefault();
    const input = e.target.refine;
    const v = input.value.trim();
    if (v.length < 2) {
      input.focus();
      input.classList.add('shake');
      setTimeout(() => input.classList.remove('shake'), 500);
      return;
    }
    refine(s, v);
  });
}

function refine(s, prompt) {
  startSearch({ mode: 'refine', parent: s.id, prompt, thread: s.thread.map((t) => t.prompt) });
}

function footer(s) {
  const st = s.stats;
  const bits = [];
  if (st) bits.push(`${nf(st.pool)} titres trouvés, ${nf(st.checked)} fiches vérifiées`);
  if (st?.ai?.proposed) bits.push(`${st.ai.verified} des ${st.ai.proposed} titres proposés par l'IA existent bien sur TMDB`);
  bits.push(s.engine ? `Choix et arguments : ${s.engine}` : 'Mode simple, sans IA : classement calculé');
  return `<p class="res-foot">${bits.map(esc).join('<br>')}</p>`;
}

