// Application à chaud de la configuration publique côté client (sans rechargement ni recompilation).
// Contient les valeurs de secours par défaut si la configuration distante est absente.
import { state } from './state.js';

export const CLIENT_DEFAULTS = {
  instanceName: 'MovieFinder',
  'theme.accentColor': '#f6c36a',
  'theme.accentDeepColor': '#d9a043',
  'theme.backgroundColor': '#120e1a',
  'theme.ambientOpacity': 0.34,
  'theme.posterWidth': 148,
  'theme.reducedMotion': false,
  'content.tagline': 'Décris ce que tu as envie de voir, on le trouve.',
  'content.homeTitleSuffix': "qu'est-ce qu'on regarde ce soir ?",
  'content.searchPlaceholder': 'Une romance coréenne récente et originale, où deux amis d’enfance se retrouvent des années plus tard…',
  'content.footerNotice': '',
  'content.moodSuggestions': [],
  registrationMode: 'open',
  userKeys: true,
  'features.enableTonight': true,
  'features.enableJournal': true,
  'features.enableAmbientArt': true,
  'features.enableFooterLinks': true,
  defaultRegion: 'FR',
  defaultLanguage: 'fr-FR',
  'behavior.defaultMedia': 'any',
  'behavior.minPromptLength': 2,
  'behavior.maxPromptLength': 600,
  'behavior.maintenanceMode': false,
  'behavior.maintenanceMessage': 'Une maintenance est en cours. Quelques fonctionnalités peuvent être ralenties.',
  'integrations.repoUrl': 'https://github.com/znvcx/moviefinder',
  'integrations.supportUrl': '',
  'performance.quickSearchDebounce': 220,
};

const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const SAFE_URL_RE = /^https?:\/\//i;

export function cfg(key) {
  const src = state.previewConfig || state.config || {};
  return src[key] !== undefined ? src[key] : CLIENT_DEFAULTS[key];
}

export function safeUrl(url, fallback = '') {
  const s = String(url || '').trim();
  return SAFE_URL_RE.test(s) ? s : fallback;
}

export function setRuntimeConfig(publicCfg, version) {
  if (publicCfg && typeof publicCfg === 'object') {
    state.config = { ...CLIENT_DEFAULTS, ...publicCfg };
  } else if (!state.config) {
    state.config = { ...CLIENT_DEFAULTS };
  }
  if (version !== undefined) state.configVersion = version;
  if (!state.previewConfig) applyRuntimeConfig(state.config);
}

export function setPreviewConfig(draftOverride) {
  if (!draftOverride) {
    state.previewConfig = null;
    applyRuntimeConfig(state.config || CLIENT_DEFAULTS);
    document.documentElement.removeAttribute('data-config-preview');
  } else {
    state.previewConfig = { ...CLIENT_DEFAULTS, ...(state.config || {}), ...draftOverride };
    applyRuntimeConfig(state.previewConfig);
    document.documentElement.setAttribute('data-config-preview', '1');
  }
  window.dispatchEvent(new CustomEvent('mf:config', { detail: state.previewConfig || state.config }));
}

export function applyRuntimeConfig(c = state.previewConfig || state.config || CLIENT_DEFAULTS) {
  const root = document.documentElement;
  const accent = COLOR_RE.test(String(c['theme.accentColor'] || '')) ? c['theme.accentColor'] : CLIENT_DEFAULTS['theme.accentColor'];
  const accentDeep = COLOR_RE.test(String(c['theme.accentDeepColor'] || '')) ? c['theme.accentDeepColor'] : CLIENT_DEFAULTS['theme.accentDeepColor'];
  const bg = COLOR_RE.test(String(c['theme.backgroundColor'] || '')) ? c['theme.backgroundColor'] : CLIENT_DEFAULTS['theme.backgroundColor'];
  const ambientOpacity = Number.isFinite(Number(c['theme.ambientOpacity'])) ? Math.max(0, Math.min(0.6, Number(c['theme.ambientOpacity']))) : 0.34;
  const posterWidth = Number.isFinite(Number(c['theme.posterWidth'])) ? Math.max(112, Math.min(216, Number(c['theme.posterWidth']))) : 148;
  const reducedMotion = !!c['theme.reducedMotion'];
  const ambientEnabled = c['features.enableAmbientArt'] !== false;

  root.style.setProperty('--lamp', accent);
  root.style.setProperty('--lamp-deep', accentDeep);
  root.style.setProperty('--night', bg);
  root.style.setProperty('--ambient-opacity', ambientEnabled ? String(ambientOpacity) : '0');
  root.style.setProperty('--pw', `${posterWidth}px`);
  root.classList.toggle('cfg-reduced-motion', reducedMotion);
  root.classList.toggle('cfg-no-ambient', !ambientEnabled);
  root.classList.toggle('cfg-hide-tonight', c['features.enableTonight'] === false);
  root.classList.toggle('cfg-hide-journal', c['features.enableJournal'] === false);

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', bg);

  const name = c.instanceName || CLIENT_DEFAULTS.instanceName;
  document.title = name;

  // Mise à jour en direct du bandeau de maintenance
  let banner = document.getElementById('cfg-maintenance-banner');
  if (c['behavior.maintenanceMode']) {
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'cfg-maintenance-banner';
      banner.className = 'cfg-maintenance-banner';
      banner.setAttribute('role', 'status');
      document.body.prepend(banner);
    }
    banner.textContent = c['behavior.maintenanceMessage'] || CLIENT_DEFAULTS['behavior.maintenanceMessage'];
  } else {
    banner?.remove();
  }
}
