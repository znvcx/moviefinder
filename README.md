# MovieFinder

Décris le film ou la série que tu as envie de voir, avec tes mots. MovieFinder cherche dans la base de [TMDB](https://www.themoviedb.org) les titres qui correspondent, vérifie chacun d'eux et t'explique pourquoi il te plaira, en tenant compte de ce que tu as déjà vu, aimé ou détesté.

> « Une romance coréenne récente, originale, où deux amis d'enfance se retrouvent des années plus tard »

Application web auto-hébergeable, multi-utilisateurs, avec ta propre clé d'IA (BYOK) : Anthropic, OpenAI, Google Gemini, Mistral, OpenRouter, Groq, DeepSeek, xAI, ou n'importe quel serveur compatible OpenAI (Ollama, LM Studio). Sans moteur IA, elle fonctionne quand même en mode simple.

*English: MovieFinder is a self-hosted, multi-user film & TV finder. Describe what you want to watch in plain words; an AI engine of your choice (bring your own key) turns it into a search plan, real titles are gathered and verified on TMDB, then the AI picks the best matches and explains each one, using your watch history and ratings. The interface is in French.*

## Ce que ça fait

- **Recherche en langage naturel**, en direct : on voit le moteur comprendre la demande, fouiller TMDB, vérifier les fiches, puis choisir.
- **Aucun titre inventé** : chaque titre proposé par l'IA est retrouvé sur TMDB, et les contraintes (pays, époque, type, genres exclus) sont revérifiées sur la fiche réelle avant d'être montrées.
- **Affiner en conversation** : « plus léger », « seulement des films », ou retirer un critère d'un clic. Les titres déjà montrés ne reviennent pas.
- **Tes goûts comptent** : marque ce que tu as vu, adoré, aimé ou pas aimé ; ajoute tes goûts en quelques mots. Un calibrage par glissement d'affiches permet de démarrer en une minute.
- **Fiches complètes** : affiche, logo, bande-annonce (YouTube sans cookies, chargée au clic), distribution, thèmes, et où regarder le titre dans ton pays (données JustWatch via TMDB).
- **Accueil personnel sans coût d'IA** : « Pour toi », « Parce que tu as aimé… », pépites méconnues, tendances.
- **Administration** : clé TMDB, moteurs IA de l'instance (avec relais en cas de panne), quota quotidien par personne, budget mensuel, inscriptions ouvertes ou fermées, gestion des comptes.

## Comment la recherche fonctionne

1. **Comprendre** : l'IA transforme la demande en plan structuré (type, genres, pays, années, thèmes, ambiance, personnes citées, « comme tel titre ») et propose une vingtaine de titres qu'elle connaît.
2. **Rassembler** : plusieurs chemins en parallèle sur TMDB : titres de l'IA, découverte filtrée par genres et pays, recherche par thèmes, recommandations des titres cités, filmographies.
3. **Vérifier** : les meilleurs candidats sont lus en entier (mots-clés, réalisation, distribution, pays de production). Ceux qui ne respectent pas une contrainte, ou que tu as déjà vus ou rejetés, sont écartés.
4. **Choisir** : l'IA reçoit une liste de titres réels et ton profil, choisit les plus justes et écrit pour chacun une accroche et un argument. Elle ne peut citer que des titres de la liste.

Deux appels à l'IA par recherche. Sans moteur IA (ou quota atteint), un analyseur de mots-clés en français et en anglais prend le relais et le classement est calculé.

## Installation

### YunoHost

Le paquet est dans [moviefinder_ynh](https://github.com/znvcx/moviefinder_ynh) :

```bash
sudo yunohost app install https://github.com/znvcx/moviefinder_ynh
```

Le code d'installation affiché à la fin permet de créer le compte administrateur.

### À la main

Node.js 22.13 ou plus récent.

```bash
git clone https://github.com/znvcx/moviefinder.git
cd moviefinder
npm ci --omit=dev
cp .env.example .env   # puis ajuste
npm start
```

Ouvre http://127.0.0.1:3000. Le premier compte créé devient administrateur (ou celui qui saisit `SETUP_CODE` s'il est défini). Dans l'administration, colle ta clé TMDB (gratuite, [à demander ici](https://www.themoviedb.org/settings/api)) puis ajoute un moteur IA.

Derrière un proxy (nginx, Caddy), laisse `HOST=127.0.0.1` et mets `SECURE_COOKIES=true`. Désactive la mise en tampon pour `/api/search` (la réponse arrive en flux) ; l'application envoie déjà `X-Accel-Buffering: no`.

### Essayer sans clé

```bash
npm install
npm run mock
```

Un faux TMDB avec une vingtaine de titres d'exemple et des affiches générées. Pratique pour contribuer à l'interface.

## Réglages (.env)

| Variable | Rôle |
| --- | --- |
| `PORT`, `HOST` | Adresse d'écoute (défaut `127.0.0.1:3000`). |
| `BASE_PATH` | Sous-dossier public derrière le proxy (ex. `/moviefinder`). |
| `DATA_DIR` | Dossier de la base SQLite. |
| `APP_SECRET` | Secret de chiffrement des clés (64 caractères hexadécimaux). Sinon généré dans `.secret`. |
| `SETUP_CODE` | Code à saisir pour devenir administrateur en créant le premier compte. |
| `TMDB_API_KEY` | Clé TMDB fixée par l'environnement (sinon, saisie dans l'administration). |
| `SECURE_COOKIES` | `true` en HTTPS. |
| `ALLOW_REGISTRATION` | Valeur de départ des inscriptions (modifiable ensuite dans l'administration). |
| `ALLOW_PRIVATE_URLS` | `true` pour autoriser un moteur IA sur le réseau local (Ollama). |

```bash
npm run make-admin -- personne@exemple.org   # nommer un administrateur depuis le serveur
```

## Sécurité

- Clés API (IA et TMDB) chiffrées en AES-256-GCM, liées à leur ligne en base ; jamais renvoyées au navigateur. Le secret vit hors de la base.
- Mots de passe hachés avec scrypt, sessions aléatoires stockées hachées, cookies `HttpOnly` et `SameSite`.
- En-tête obligatoire sur toute requête qui modifie (anti-CSRF), limitation de débit sur la connexion, l'inscription et les recherches.
- Politique de sécurité du contenu stricte (aucun script tiers, polices auto-hébergées, YouTube sans cookies seulement).
- Adresse d'un serveur IA personnalisé vérifiée contre le réseau interne, y compris à la connexion (rebinding DNS), sans suivi de redirection.
- Ce que la personne écrit est transmis à l'IA comme donnée délimitée ; la sélection renvoyée est recoupée avec la liste des titres réels.

Signaler une faille : voir [SECURITY.md](SECURITY.md).

## Développement

```bash
npm run dev     # redémarre à chaque modification
npm test        # tests unitaires et parcours complet (faux TMDB, faux moteur IA)
```

Pas d'étape de compilation : Express 5 et `node:sqlite` côté serveur, modules JavaScript natifs côté navigateur. Voir [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Crédits

Données et images : [TMDB](https://www.themoviedb.org). Ce produit utilise l'API de TMDB mais n'est ni approuvé ni certifié par TMDB. Offres de visionnage : JustWatch, via TMDB.

Polices : Big Shoulders Display et Schibsted Grotesk (SIL Open Font License).

Licence : MIT.
