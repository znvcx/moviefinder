import path from 'node:path';
import { readFileSync } from 'node:fs';
import express from 'express';
import { config, imageOrigin } from './config.js';
import { db, q } from './db/index.js';
import { loadUser, requireAuth, requireAdmin, requireHeader } from './lib/auth.js';
import { router as authRoutes, adminExists } from './routes/auth.js';
import { router as catalogRoutes } from './routes/catalog.js';
import { router as searchRoutes } from './routes/search.js';
import { router as meRoutes } from './routes/me.js';
import { router as adminRoutes } from './routes/admin.js';
import { router as listRoutes } from './routes/lists.js';
import { router as shareRoutes, publicRouter as sharedRoutes } from './routes/shares.js';
import { router as stremioRoutes } from './routes/stremio.js';
import { router as lifeRoutes } from './routes/life.js';
import { router as tonightRoutes } from './routes/tonight.js';
import { publicPages, notFound } from './routes/pages.js';
import { startTelemetry } from './services/telemetry.js';
import { getSetting, tmdbStatus, publicConfig, getConfigVersion } from './services/settings.js';
import { trending } from './tmdb/api.js';
import { mailPublicRouter, mailMeRouter, startMailScheduler } from './services/mail-notify.js';
import { refreshAlerts } from './services/alerts.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback');

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Permitted-Cross-Domain-Policies': 'none',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Content-Security-Policy': [
    "default-src 'self'",
    `img-src 'self' data: ${imageOrigin}`,
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "script-src 'self'",
    "connect-src 'self'",
    // Bandes-annonces : lecteur YouTube sans cookies, chargé seulement au clic.
    'frame-src https://www.youtube-nocookie.com',
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
};
app.use((req, res, next) => {
  res.set(SECURITY_HEADERS);
  if (config.secureCookies || req.secure) res.set('Strict-Transport-Security', 'max-age=31536000');
  next();
});

const api = express.Router();
// L'import d'un historique envoie des fichiers entiers : lui seul a droit à un corps plus gros,
// lu seulement une fois la session et l'en-tête vérifiés (plus bas).
const jsonSmall = express.json({ limit: '64kb' });
const jsonLarge = express.json({ limit: '12mb' });
const objectBody = (req, _res, next) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) req.body = {};
  next();
};
api.use((req, res, next) => (req.path === '/me/import' ? next() : jsonSmall(req, res, next)));
api.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex');
  next();
});
api.use(objectBody);
api.use(loadUser);
api.use(requireHeader);

/** Ce que l'interface doit savoir avant même la connexion. */
api.get('/about', (_req, res) => {
  const noAdmin = !adminExists();
  res.json({
    version: pkg.version,
    name: getSetting('instanceName'),
    registration: getSetting('registrationMode') !== 'closed',
    // Inscription possible, mais l'IA demandera une clé personnelle.
    ownKeys: getSetting('registrationMode') === 'own_keys',
    // Pas encore d'administrateur : le formulaire d'inscription propose le code d'installation.
    setup: noAdmin ? { codeRequired: !!config.setupCode, firstUser: !q.one('SELECT 1 FROM users LIMIT 1') } : null,
    tmdb: tmdbStatus().configured,
    images: config.tmdbImages,
    configVersion: getConfigVersion(),
    config: publicConfig(),
  });
});

/** Mur d'affiches de l'écran de connexion (tendances, en cache). */
api.get('/wall', async (_req, res) => {
  if (!tmdbStatus().configured) return res.json({ posters: [] });
  const list = await trending('fr-FR').catch(() => []);
  res.json({ posters: list.map((c) => c.poster).filter(Boolean).slice(0, 24) });
});

api.use('/auth', authRoutes);
// Pages partagées : lisibles sans compte.
api.use('/shared', sharedRoutes);
// Liens des e-mails (confirmation, désinscription) : ouverts sans connexion.
api.use('/mail', mailPublicRouter);
api.use(requireAuth);
api.use('/me/import', jsonLarge, objectBody);
api.use('/search', searchRoutes);
api.use('/me/mail', mailMeRouter);
api.use('/me', meRoutes);
api.use('/lists', listRoutes);
api.use('/shares', shareRoutes);
api.use('/admin', requireAdmin, adminRoutes);
api.use('/', lifeRoutes);
api.use('/', tonightRoutes);
api.use('/', catalogRoutes);
api.use((_req, _res, next) => next(Object.assign(new Error('Route inconnue.'), { status: 404 })));
const BODY_ERRORS = {
  'entity.parse.failed': 'Requête mal formée (JSON invalide).',
  'entity.too.large': 'Requête trop volumineuse.',
  'encoding.unsupported': 'Encodage de la requête non pris en charge.',
};
api.use((err, _req, res, _next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500 && !err.status) console.error('[api]', err);
  res.status(status).json({ error: status >= 500 && !err.status ? 'Erreur interne du serveur.' : BODY_ERRORS[err.type] || err.message });
});
app.use('/api', api);
// Addon Stremio : lu par l'application Stremio, sans session (jeton secret dans l'adresse).
app.use('/stremio', (_req, res, next) => {
  res.set('X-Robots-Tag', 'noindex');
  next();
}, stremioRoutes);

// Polices auto-hébergées (aucune requête vers un service tiers).
const FONTS = {
  'display.woff2': 'node_modules/@fontsource-variable/big-shoulders-display/files/big-shoulders-display-latin-wght-normal.woff2',
  'display-ext.woff2': 'node_modules/@fontsource-variable/big-shoulders-display/files/big-shoulders-display-latin-ext-wght-normal.woff2',
  'text.woff2': 'node_modules/@fontsource-variable/schibsted-grotesk/files/schibsted-grotesk-latin-wght-normal.woff2',
  'text-ext.woff2': 'node_modules/@fontsource-variable/schibsted-grotesk/files/schibsted-grotesk-latin-ext-wght-normal.woff2',
  'text-italic.woff2': 'node_modules/@fontsource-variable/schibsted-grotesk/files/schibsted-grotesk-latin-wght-italic.woff2',
};
app.get('/fonts/:file', (req, res) => {
  const rel = FONTS[req.params.file];
  if (!rel) return res.status(404).end();
  res.sendFile(path.join(config.root, rel), { headers: { 'Cache-Control': 'public, max-age=31536000, immutable', 'Content-Type': 'font/woff2' } });
});

app.get(['/sw.js', '/manifest.webmanifest'], (_req, res, next) => {
  res.set('Cache-Control', 'no-cache');
  next();
});
app.use(publicPages(pkg.version));
app.use(
  express.static(config.publicDir, {
    index: false,
    maxAge: '1h',
    setHeaders: (res, file) => {
      if (/\.(js|css|html|json)$/.test(file)) res.set('Cache-Control', 'no-cache');
    },
  })
);
app.get('/{*splat}', notFound);

const server = app.listen(config.port, config.host, () => {
  console.log(`\n  MovieFinder tourne sur http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}\n`);
  if (!tmdbStatus().configured) console.log("  La base de films n'est pas branchée : saisis une clé TMDB dans l'administration (ou TMDB_API_KEY).");
  if (!adminExists()) console.log(config.setupCode ? "  Crée le premier compte avec le code d'installation pour devenir administrateur." : '  Le premier compte créé deviendra administrateur.');
});

// Envois d'e-mails et recherche des alertes en arrière-plan (seulement pour qui a demandé les e-mails).
startMailScheduler({ refresh: refreshAlerts });

// Statistiques communes : une fois par semaine, seulement si l'administrateur a dit oui.
startTelemetry();

let stopping = false;
function shutdown(signal, code = 0) {
  if (stopping) return;
  stopping = true;
  console.log(`[serveur] ${signal} reçu : arrêt.`);
  server.close();
  setTimeout(() => {
    db.close();
    process.exit(code);
  }, 500).unref();
}
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => shutdown(signal));
// Restauration d'une sauvegarde : arrêt avec un code non nul, pour que le superviseur (systemd) relance le service.
process.on('mf:restart', () => shutdown('restauration', 75));
