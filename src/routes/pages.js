import { readFileSync } from 'node:fs';
import { Router } from 'express';
import { config } from '../config.js';
import { getSetting } from '../services/settings.js';
import { aboutContent } from '../../public/js/views/about.js';
import { changelogContent } from '../../public/js/views/changelog.js';
import { TITLE_PATH } from '../../public/js/state.js';
import { esc } from '../../public/js/ui.js';

const template = readFileSync(new URL('../../public/index.html', import.meta.url), 'utf8');
const releases = JSON.parse(readFileSync(new URL('../../public/changelog.json', import.meta.url), 'utf8'));
const basePath = config.basePath === '/' ? '/' : `${config.basePath}/`;
const paths = ['', 'a-propos', 'changelog'];
const siteUrl = (req) => `${req.protocol}://${req.get('host')}${basePath}`;

function page(res, { title, description, url, site, body, status = 200, app = true }) {
  const canonical = url ? `
  <link rel="canonical" href="${esc(url)}">
  <meta property="og:type" content="website">
  <meta property="og:locale" content="fr_FR">
  <meta property="og:site_name" content="${esc(site.name)}">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:url" content="${esc(url)}">
  <meta property="og:image" content="${esc(site.url)}icons/icon-512.png">
  <meta property="og:image:alt" content="Logo de ${esc(site.name)}">
  <meta name="twitter:card" content="summary">` : '';
  const schema = url && url === site.url
    ? `<script type="application/ld+json">${JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        name: site.name,
        url,
        description,
        inLanguage: 'fr',
      }).replace(/</g, '\\u003c')}</script>`
    : '';
  const html = template
    .replace('<base href="/">', () => `<base href="${esc(basePath)}">`)
    .replace('<!-- page-head -->', () => `<title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">${canonical}
  ${schema}`)
    .replace('<!-- app-script -->', app ? '<script type="module" src="js/app.js"></script>' : '')
    .replace('<!-- page-content -->', () => body);
  if (!url) res.set('X-Robots-Tag', 'noindex');
  res.set('Cache-Control', 'no-cache').status(status).type('html').send(html);
}

function publicContent(content) {
  return `<main>${content}</main>
    <footer class="foot">
      <nav class="links" aria-label="Découvrir">
        <a href="./">Accueil</a>
        <a href="a-propos">À propos</a>
        <a href="changelog">Change Logs</a>
      </nav>
    </footer>`;
}

export function publicPages(version) {
  const router = Router({ caseSensitive: true, strict: true });
  router.get(/^\/index\.html$/i, (_req, res) => res.redirect(301, basePath));
  router.get(['/a-propos/', '/changelog/'], (req, res) => res.redirect(301, `${basePath}${req.path.slice(1, -1)}`));
  router.get('/robots.txt', (req, res) => res.type('text/plain').send(`User-agent: *\nAllow: /\nSitemap: ${siteUrl(req)}sitemap.xml\n`));
  router.get('/sitemap.xml', (req, res) => {
    const url = siteUrl(req);
    const entries = paths.map((p) => `  <url><loc>${esc(url + p)}</loc></url>`);
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join('\n')}\n</urlset>\n`);
  });
  router.get(paths.map((p) => `/${p}`), (req, res) => {
    const name = getSetting('instanceName');
    const site = { name, url: siteUrl(req) };
    const path = req.path.slice(1);
    let title = `${name} | Trouve un film ou une série à regarder`;
    let description = `Décris le film ou la série que tu as envie de voir. ${name} cherche des titres qui correspondent à ta demande et à tes goûts.`;
    let content = `<div class="page narrow"><h1 class="h-page">${esc(name)}</h1><p class="lede">${esc(description)}</p><noscript><p>Active JavaScript pour te connecter et chercher des films et séries.</p></noscript></div>`;
    if (path === 'a-propos') {
      title = `À propos de ${name}`;
      description = `Découvre comment ${name} recommande des films et des séries, utilise les données de TMDB et protège tes données personnelles.`;
      content = aboutContent(name, version);
    } else if (path === 'changelog') {
      title = `Nouveautés | ${name}`;
      description = `Consulte les nouveautés de ${name}, les améliorations et les corrections apportées à chaque version.`;
      content = changelogContent(releases);
    }
    page(res, { title, description, url: site.url + path, site, body: publicContent(content) });
  });
  router.get(['/t/:media/:id', '/t/:media/:id/'], (req, res, next) => {
    if (!TITLE_PATH.test(req.path.slice(1).replace(/\/$/, ''))) return next();
    const name = getSetting('instanceName');
    const description = 'Connecte-toi pour consulter cette fiche.';
    page(res, { title: `Fiche | ${name}`, description, body: publicContent(`<div class="page narrow"><h1 class="h-page">Fiche du titre</h1><p>${description}</p></div>`) });
  });
  return router;
}

export function notFound(_req, res) {
  const description = "Cette page n'existe pas.";
  page(res, { title: 'Page introuvable', description, body: publicContent(`<div class="page narrow"><h1 class="h-page">Page introuvable</h1><p>${description}</p></div>`), status: 404, app: false });
}
