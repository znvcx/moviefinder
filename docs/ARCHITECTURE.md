# Architecture

## Vue d'ensemble

```
navigateur (modules JS natifs, sans build)
   │  fetch JSON, et flux NDJSON pour /api/search
   ▼
Express 5 ─ routes/        auth, catalog, search, me, lists, shares, life, tonight, stremio, admin, pages
   │        reco/           intent → retrieve → rank → pipeline
   │        tmdb/           client (cache SQLite), api, normalize, genres, countries, certs, providers
   │        llm/            fournisseurs (Anthropic, OpenAI et compatibles, Gemini)
   │        services/       réglages de l'instance, schéma de configuration (config-schema), moteurs IA, quotas, avis (marks), import, contrôle parental, limites, suivi des séries, journal, à plusieurs (social), alertes, sélection sans IA, jeton Stremio, e-mail (mail, mail-notify), participation aux statistiques (telemetry)
   │        lib/             sessions et portail (auth), chiffrement (crypto), mots de passe, requêtes sortantes (net), utilitaires
   ▼
SQLite (node:sqlite, WAL) ─ users, sessions, settings, settings_audit, ai_engines, titles, marks, searches, usage, cache, lists, list_items, shares, reset_tokens, progress, journal, tonight, alerts, watch_state, recos, matches, match_members, match_votes, mail_prefs, mail_outbox
```

## La recherche (`src/reco/`)

| Étape | Fichier | Ce qui se passe |
| --- | --- | --- |
| Comprendre | `intent.js` | L'IA renvoie un plan JSON (schéma dans `intentSystem`). `sanitizeIntent` écarte toute valeur hors format. Sans IA : `heuristicIntent`. |
| Rassembler | `retrieve.js` | Titres de l'IA retrouvés un par un (`findTitle`, avec seuil de ressemblance et d'année), découverte TMDB par genres, par thèmes, par popularité et par note, recommandations des titres cités, filmographies. Chaque candidat garde ses provenances. |
| Vérifier | `pipeline.js`, `rank.js` | Pré-score (`preScore`), lecture complète des 36 à 72 meilleurs, contraintes dures (`rejectReason`), score final (`fullScore`). |
| Choisir | `rank.js` | L'IA reçoit au plus 30 lignes compactes (`candidateLine`) ; `sanitizePicks` ne garde que des réfs de la liste. Sans IA : score calculé et argument écrit à partir des données (`basicPitch`). |

Le profil de goût (`taste.js`) agrège les avis en affinités normalisées par dimension (genres, pays, thèmes, personnes, décennies). Il sert au score, au texte envoyé à l'IA et à l'accueil « Pour toi ».

## Autour de la recherche

- À plusieurs (`services/social.js`) : `users.social` (désactivé par défaut) rend visible ; il faut l'être pour voir les autres. `groupContext` réunit ce que chacun a vu ou détesté, l'âge le plus bas et toutes les limites ; `groupScore` (`reco/taste.js`) pèse la moyenne et le moins enthousiaste. L'IA reçoit les goûts des autres sans leurs noms.
- Limites personnelles (`services/limits.js`) : mots-clés TMDB. Elles filtrent ce qui est proposé (`filterSuggestions` dans `services/parental.js`, `rejectReason` dans `reco/rank.js`), jamais les listes de la personne.
- « Choisis pour moi » et le match (`services/suggest.js`) : sans IA ni coût.
- Alertes (`services/alerts.js`) : calculées à la visite, au plus toutes les six heures, par comparaison avec `watch_state`. Pas de notification poussée.
- Journal : seules les séances déclarées y entrent (fiche, ou réponse à « Alors ? »), jamais un simple « déjà vu ».
- Programmes (`POST /program`) : une liste ordinaire, avec `position` et `note`. Sans IA, le thème doit contenir un genre, un pays, une époque ou un nom.

## Moteurs IA

`services/engines.js` choisit la chaîne de moteurs : ceux de la personne (si l'instance l'autorise), sinon ceux de l'instance si son compte y a droit (`users.instance_keys`, fixé à l'inscription selon `registrationMode`, modifiable dans « Comptes ») et tant que le quota du jour et le budget du mois le permettent. `callChain` essaie le moteur par défaut puis les suivants. Chaque appel est compté (jetons, coût estimé d'après `llm/pricing.js`).

`llm/models.js` demande au fournisseur les modèles qu'une clé permet d'utiliser. `llm/pricing.js` lit leurs tarifs dans le catalogue public d'OpenRouter (une fois par jour, gardé dans `DATA_DIR/prices.json`), avec une grille intégrée en secours ; un tarif saisi à la main passe devant.

## Interface (`public/`)

- `js/app.js` : coque, recherche rapide et navigation. Les films et séries ont une page (`/t/movie/123` ou `/t/tv/123`) dans le contenu principal. Les anciens liens avec ancre sont redirigés par le navigateur. Les autres vues du compte utilisent leurs ancres habituelles.
- `src/routes/pages.js` : l'accueil, À propos et les Change Logs ont un contenu HTML public, leurs propres métadonnées et figurent dans le plan du site. Les fiches demandent une session et sont exclues de l'indexation. Les URL utilisent le domaine vu par le serveur et `BASE_PATH` quand l'instance est installée sous un préfixe.
- `js/components.js` : affiches, rangées, boutons d'avis (un seul écouteur global, état synchronisé par l'événement `mf:mark`), bande-annonce, lumière d'ambiance.
- `js/telemetry.js` : écran de demande à la première visite d'un administrateur (`mountTelemetryAsk`, appelé par `app.js`) et carte de réglage dans l'administration (`mountTelemetryCard`, appelé par `views/admin.js`), via `/api/admin/telemetry`.
- `js/views/` : une vue par page ; `render(root, ...params)` renvoie une fonction de nettoyage.

## E-mail (`services/mail.js`)

Envoi par l'API HTTP de Mailgun, sans dépendance. Les réglages sont dans le domaine `mail` du schéma de configuration (région, domaine, clé chiffrée, expéditeur, interrupteur) et se lisent à chaque envoi. Ce domaine porte un `guide` (étapes, liens, bouton d'essai) que l'administration affiche en tête de section : un nouveau fournisseur n'a rien à ajouter côté interface. `POST /api/admin/mail/test` écrit toujours à l'adresse du compte administrateur. Utiliser `mailEnabled()` avant de proposer une fonction qui envoie. `MAILGUN_BASE_URL` ne sert qu'aux tests. Le même module est repris tel quel dans les autres « Finder ».

### Notifications par e-mail (`services/mail-notify.js`)

Module identique dans chaque « Finder » (aucune dépendance entre projets : la copie vit dans le projet). Chaque personne choisit pour elle-même : aucun, immédiat ou résumé quotidien, **désactivé par défaut**. Le premier choix passe par une double confirmation : un lien signé (HMAC lié à l'adresse) est envoyé à l'adresse du compte, pour ne jamais écrire à quelqu'un sans son accord ; changer d'adresse annule le consentement. Chaque e-mail porte un lien et un en-tête de désinscription signés. Les liens sont des GET sous `/api/mail/*` (publics, hors authentification) et utilisent l'adresse publique `mail.publicUrl`, obligatoire pour que les notifications partent. Un événement appelle `queueMail(userId, {key, title, body, link})` : la clé est unique par personne (pas de doublon), la file est la table `mail_outbox`, vidée par `startMailScheduler()` (tick d'une minute, regroupement, écart de 5 min en immédiat, heure du résumé réglable, 5 essais puis abandon, purge après 30 jours). Le même planificateur peut recevoir un callback `refresh(user)` qui calcule les événements en arrière-plan pour les seuls abonnés. Tables : `mail_prefs`, `mail_outbox`. Réglages : `mail.publicUrl`, `mail.digestHour`, `mail.refreshHours`.

## Données externes

- TMDB : toutes les réponses sont mises en cache (6 h à 30 jours selon la nature), une copie périmée sert de secours si TMDB ne répond pas.
- Images : servies directement par le CDN de TMDB (`image.tmdb.org`).
- Bandes-annonces : `youtube-nocookie.com`, chargé seulement au clic.

## Comptes, partage, sauvegarde

- Portail (`lib/auth.js`, `ssoLogin`) : l'identifiant transmis par le proxy dans `SSO_HEADER` n'est cru que sur une connexion venue de la boucle locale. Le compte est retrouvé par `users.sso_user`, sinon créé sans mot de passe. Jamais rattaché d'office à un compte classique de même adresse (les adresses ne sont pas vérifiées) : `POST /me/link` le fait sur preuve du mot de passe et verse les données dans l'ancien compte. La session ouverte porte `via = 'sso'` et se ferme dès qu'une requête du proxy arrive sans identifiant (déconnexion du portail).
- Mot de passe oublié : `reset_tokens` garde l'empreinte d'un jeton à usage unique (48 h), créé par l'administration ou `scripts/reset-link.mjs`. L'utiliser ferme toutes les sessions du compte.
- Partage (`routes/shares.js`) : un jeton aléatoire désigne une recherche, une liste ou une fiche. La page publique `#/partage/<jeton>` lit `/api/shared/<jeton>`, construit uniquement depuis la base (aucun appel TMDB ni IA), sans adresse e-mail.
- Addon Stremio (`routes/stremio.js`, monté sur `/stremio`, hors de `/api`) : `/stremio/<jeton>/manifest.json` et `/stremio/<jeton>/catalog/<type>/<id>[/<extra>].json`, en CORS ouvert. `users.stremio_token` garde l'empreinte du jeton, `stremio_token_enc` le jeton chiffré pour que les réglages le réaffichent (`/api/me/stremio` : lire, renouveler, désactiver). Le jeton vit dans `services/stremio.js`. Les rangées viennent de `homeData` (accueil sans titre à la une, gardé 20 min en mémoire), des avis et des listes en base, et de `runSearch` pour le catalogue de recherche. Pour épargner l'IA, une phrase n'y part que si elle décrit une envie (trois mots, ou un genre, un pays, une époque reconnus par `heuristicIntent`), n'est pas exactement un titre ou un nom connu de TMDB, n'a pas été cherchée dans les trois derniers jours (les résultats sont alors repris) et n'a pas été remplacée par une autre dans les 1,5 s (frappe en cours). Stremio demande films et séries en même temps : une seule recherche est lancée et gardée une heure. Une réponse vide n'est pas mise en cache. Le contrôle parental s'applique à chaque rangée. `users.stremio_search` (1 par défaut) : à 0, le manifeste n'annonce pas la recherche et un addon déjà installé reçoit une réponse vide. Le nom de l'addon, des rangées et des liens porte celui du compte, et l'identifiant du manifeste est propre au compte. Ressource `stream` : sur la fiche d'un titre (`tt…`, ou `tt…:saison:épisode`), deux entrées à `externalUrl` ouvrent `/stremio/<jeton>/act/<réf>/(watchlist|seen|rate)`, qui applique l'avis par `writeMark` (idempotent) et répond par une petite page HTML sans script, avec les avis possibles. La lecture du manifeste prépare l'accueil en arrière-plan ; `users.stremio_used_at` note le passage de Stremio (au plus toutes les 5 minutes) pour les réglages. Chaque titre est converti en identifiant IMDb (lu en une requête dans les fiches résumées, sinon sur la fiche TMDB) ; ceux qui n'en ont pas sont omis.
- Contrôle parental (`services/parental.js`, `tmdb/certs.js`) : `users.max_age` filtre toutes les listes (accueil, fiches, recherche, personnes). Un titre sans classification n'est montré que s'il relève de l'animation ou du familial.
- Restauration (`routes/admin.js`) : le fichier reçu est vérifié (en-tête SQLite, tables, `quick_check`, au moins un administrateur), posé en `restore-pending.db`, puis le processus sort avec le code 75. Au démarrage suivant, `db/index.js` met l'ancienne base de côté et installe la nouvelle avant de l'ouvrir.
- Participation aux statistiques (`services/telemetry.js`, `routes/admin.js` `/admin/telemetry`) : état stocké dans `settings` sous la clé `telemetry`, hors du schéma de configuration (non touché par l'export, l'import ou la réinitialisation). Tant que `TELEMETRY_URL` est défini et qu'aucune réponse n'est enregistrée, `askTelemetry` affiche la question à l'administrateur. En cas d'accord, `startTelemetry()` envoie chaque semaine la version et les totaux de comptes (dont actifs sur 30 jours) ; en cas de retrait, une demande d'effacement est envoyée (réessayée jusqu'à 30 jours en cas d'échec).
