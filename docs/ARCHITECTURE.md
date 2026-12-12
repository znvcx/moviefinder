# Architecture

## Vue d'ensemble

```
navigateur (modules JS natifs, sans build)
   │  fetch JSON, et flux NDJSON pour /api/search
   ▼
Express 5 ─ routes/        auth, catalog, search, me, admin
   │        reco/           intent → retrieve → rank → pipeline
   │        tmdb/           client (cache SQLite), api, normalize, genres
   │        llm/            fournisseurs (Anthropic, OpenAI et compatibles, Gemini)
   │        services/       réglages de l'instance, moteurs IA, quotas
   ▼
SQLite (node:sqlite, WAL) ─ users, sessions, settings, ai_engines, titles, marks, searches, usage, cache
```

## La recherche (`src/reco/`)

| Étape | Fichier | Ce qui se passe |
| --- | --- | --- |
| Comprendre | `intent.js` | L'IA renvoie un plan JSON (schéma dans `intentSystem`). `sanitizeIntent` écarte toute valeur hors format. Sans IA : `heuristicIntent`. |
| Rassembler | `retrieve.js` | Titres de l'IA retrouvés un par un (`findTitle`, avec seuil de ressemblance et d'année), découverte TMDB par genres, par thèmes, par popularité et par note, recommandations des titres cités, filmographies. Chaque candidat garde ses provenances. |
| Vérifier | `pipeline.js`, `rank.js` | Pré-score (`preScore`), lecture complète des 36 à 72 meilleurs, contraintes dures (`rejectReason`), score final (`fullScore`). |
| Choisir | `rank.js` | L'IA reçoit au plus 30 lignes compactes (`candidateLine`) ; `sanitizePicks` ne garde que des réfs de la liste. Sans IA : score calculé et argument écrit à partir des données (`basicPitch`). |

Le profil de goût (`taste.js`) agrège les avis en affinités normalisées par dimension (genres, pays, thèmes, personnes, décennies). Il sert au score, au texte envoyé à l'IA et à l'accueil « Pour toi ».

## Moteurs IA

`services/engines.js` choisit la chaîne de moteurs : ceux de la personne (si l'instance l'autorise), sinon ceux de l'instance tant que le quota du jour et le budget du mois le permettent. `callChain` essaie le moteur par défaut puis les suivants. Chaque appel est compté (jetons, coût estimé d'après `llm/pricing.js`).

## Interface (`public/`)

- `js/app.js` : routage par ancre, coque, recherche rapide. Une fiche (`#/t/movie/123`) s'ouvre en panneau au-dessus de la vue en cours, qui reste en place.
- `js/components.js` : affiches, rangées, boutons d'avis (un seul écouteur global, état synchronisé par l'événement `mf:mark`), bande-annonce, lumière d'ambiance.
- `js/views/` : une vue par page ; `render(root, ...params)` renvoie une fonction de nettoyage.

## Données externes

- TMDB : toutes les réponses sont mises en cache (6 h à 30 jours selon la nature), une copie périmée sert de secours si TMDB ne répond pas.
- Images : servies directement par le CDN de TMDB (`image.tmdb.org`).
- Bandes-annonces : `youtube-nocookie.com`, chargé seulement au clic.
