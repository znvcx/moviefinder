# MovieFinder

Décris le film ou la série que tu as envie de voir, avec tes mots. MovieFinder cherche dans la base de [TMDB](https://www.themoviedb.org) les titres qui correspondent, vérifie chacun d'eux et t'explique pourquoi il te plaira, en tenant compte de ce que tu as déjà vu, aimé ou détesté.

> « Une romance coréenne récente, originale, où deux amis d'enfance se retrouvent des années plus tard »

Application web auto-hébergeable, multi-utilisateurs, avec ta propre clé d'IA (BYOK) : Anthropic, OpenAI, Google Gemini, Mistral, OpenRouter, Groq, DeepSeek, Grok (xAI), ou n'importe quel serveur compatible OpenAI (Ollama, LM Studio). Sans moteur IA, elle fonctionne quand même en mode simple.

*English: MovieFinder is a self-hosted, multi-user film & TV finder. Describe what you want to watch in plain words; an AI engine of your choice (bring your own key) turns it into a search plan, real titles are gathered and verified on TMDB, then the AI picks the best matches and explains each one, using your watch history and ratings. The interface is in French.*

![Une demande de film dans MovieFinder, et les titres proposés avec leur explication](docs/accueil.webp)

## Ce que ça fait

- **Recherche en langage naturel**, en direct : on voit le moteur comprendre la demande, fouiller TMDB, vérifier les fiches, puis choisir.
- **Aucun titre inventé** : chaque titre proposé par l'IA est retrouvé sur TMDB, et les contraintes (pays, époque, type, genres exclus) sont revérifiées sur la fiche réelle avant d'être montrées.
- **Affiner en conversation** : « plus léger », « seulement des films », ou retirer un critère d'un clic. Les titres déjà montrés ne reviennent pas.
- **Tes goûts comptent** : note les films et séries de 0 à 10 et ajoute tes goûts en quelques mots. Le calibrage te propose des titres connus pour démarrer en une minute.
- **Fiches complètes** : affiche, logo, bande-annonce (YouTube sans cookies, chargée au clic), distribution, thèmes, et où regarder le titre dans ton pays (données JustWatch via TMDB).
- **Mes plateformes** : coche tes abonnements ; « sur mes plateformes » ou « sur Canal+ » dans une demande devient une contrainte, les titres inclus passent devant, et l'accueil propose une sélection de ce que tu peux voir sans rien payer de plus.
- **Accueil personnel sans coût d'IA** : « Pour toi », « Parce que tu as aimé… », « Sur tes plateformes », sorties à venir, pépites méconnues, tendances.
- **Import de l'historique** : export Letterboxd (le ZIP tel quel), IMDb, CSV libre, ou export MovieFinder. Les avis déjà donnés ne sont jamais écrasés.
- **Listes** : la liste « à voir » se trie et se filtre (films ou séries, sur mes plateformes) ; des listes personnelles en plus (« Pour Noël », « Avec les enfants »).
- **Partage en lecture seule** : un lien public, révocable, pour une recherche, une liste ou une fiche, sans compte à créer pour le lire.
- **Dans Stremio** : MovieFinder s'installe comme addon Stremio. « Pour toi », « À voir », « Sur tes plateformes », tes listes et ta dernière recherche y deviennent des rangées ; une envie tapée dans la recherche de Stremio est confiée à l'IA (un simple titre ne lui coûte rien) ; sur chaque fiche Stremio, deux liens ajoutent le titre à « à voir » ou le notent comme vu, avec ton avis. Les titres sont désignés par leur identifiant IMDb : Stremio affiche la fiche et tes addons habituels trouvent de quoi les lire. Plusieurs personnes d'un foyer peuvent installer chacune leur addon sur le même compte Stremio : le nom de chacune s'affiche sur ses rangées. La recherche IA depuis Stremio peut être coupée compte par compte dans les réglages (activée par défaut).
- **Comme une application** : MovieFinder s'installe sur téléphone, tablette ou ordinateur (PWA). Sur Android et dans Chrome ou Edge, menu « Installer l'application » ; sur iPhone et iPad, dans Safari, Partager puis « Sur l'écran d'accueil ». Il faut que l'instance soit servie en HTTPS.
- **À plusieurs** : qui le souhaite se rend visible ; on peut alors chercher un titre qui convient à tous, ou lancer un match où chacun trie les mêmes affiches.
- **Ce soir** : « Choisis pour moi » donne un seul titre selon le temps disponible ; le lendemain, l'application demande ce que tu en as pensé.
- **Séries** : en cours, en pause, abandonnée ou terminée, avec la saison et l'épisode.
- **Journal** : les séances, avec qui, et le bilan de l'année.
- **Alertes** : dans l'application, quand un titre attendu sort ou arrive sur une de tes plateformes, ou qu'une saison paraît.
- **Ce que je ne veux pas voir** : des sujets écartés des suggestions et signalés sur les fiches (d'après les mots-clés TMDB, donc indicatif).
- **Conseils, programmes, abonnements** : conseiller un titre à un proche, composer un cycle ordonné, savoir quels abonnements servent à ta liste, ou demander « est-ce que ça va me plaire ? ».
- **Sagas** : une fiche montre les autres volets de sa saga, dans l'ordre.
- **Bilan des recherches** : « Mes recherches » indique combien de suggestions ont été vues et aimées, et ce retour nourrit les recherches suivantes.
- **Contrôle parental** : un compte peut être limité à un âge (classifications du pays du compte), partout dans l'application.
- **Portail YunoHost** : connexion sans mot de passe pour les personnes du portail, à côté des comptes classiques.
- **Mon compte** : prénom, adresse e-mail, mot de passe, pays, langue, plateformes, appareils connectés ; export de toutes ses données et suppression du compte.
- **Administration** : clé TMDB, moteurs IA de l'instance (avec relais en cas de panne), quota quotidien par personne, budget mensuel, consommation par mois et par personne, inscriptions fermées, ouvertes, ou ouvertes avec clé IA personnelle, accès de chaque compte aux clés IA de l'instance, gestion des comptes, liens de mot de passe oublié, sauvegarde et restauration de la base.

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

### E-mail (facultatif)

Pour envoyer des e-mails, ouvre Administration, onglet « Configuration », section « E-mail (Mailgun) » : un guide pas à pas explique où créer le domaine d'envoi et la clé API, quoi saisir, et un bouton envoie un message d'essai à ton adresse. Sans cela, l'application n'envoie jamais d'e-mail.

Derrière un proxy (nginx, Caddy), laisse `HOST=127.0.0.1` et mets `SECURE_COOKIES=true`. Désactive la mise en tampon pour `/api/search` (la réponse arrive en flux) ; l'application envoie déjà `X-Accel-Buffering: no`.

Une fois l'envoi configuré, renseigne aussi **l'adresse publique** de l'application (champ du même panneau) : elle sert aux liens des e-mails. Chaque personne peut alors demander ses notifications par e-mail dans ses réglages (aucun envoi par défaut, confirmation par lien, désinscription en un clic).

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
| `PRICES_URL` | Catalogue public des tarifs, relu une fois par jour quand un moteur IA est branché. Aucune clé n'y est envoyée. Vide : jamais appelé. Par défaut, celui d'OpenRouter. |
| `SSO_HEADER` | En-tête qui porte l'identifiant de la personne connectée au portail (YunoHost : `ynh_user`). Vide : pas de connexion par portail. |
| `SSO_EMAIL_HEADER`, `SSO_NAME_HEADER` | En-têtes de l'adresse et du nom (YunoHost : `ynh_user_email`, `ynh_user_fullname`). |
| `SSO_ADMINS` | Identifiants du portail qui deviennent administrateurs à leur première visite (séparés par des virgules). |
| `SSO_PORTAL_URL` | Adresse du portail, montrée à la place de « Se déconnecter ». |

Les en-têtes du portail ne sont lus que sur les requêtes venues de la machine elle-même (le proxy) : l'application doit écouter sur `127.0.0.1` derrière un proxy qui efface ces en-têtes quand ils viennent du navigateur, ce que fait SSOwat.

```bash
npm run make-admin -- personne@exemple.org   # nommer un administrateur depuis le serveur
npm run reset-link -- personne@exemple.org   # lien de mot de passe oublié (48 h), sans e-mail
```

La sauvegarde et la restauration de la base se font aussi depuis l'administration. Une restauration remplace la base au redémarrage (l'ancienne est gardée dans `moviefinder.before-restore.db`) : l'application doit tourner sous un superviseur qui la relance (systemd, `Restart=on-failure`).

## Participation aux statistiques

À sa première visite, l'administrateur voit un écran qui lui demande si son instance peut être comptée. Sans son accord, rien n'est envoyé. S'il accepte, l'instance envoie une fois par semaine à [ping.zrx.one](https://ping.zrx.one/) : un numéro tiré au hasard, le nom et la version de l'application, le nombre de comptes et le nombre de comptes actifs depuis 30 jours. Aucun nom, aucune adresse, aucun contenu.

Le choix se change à tout moment dans **Administration**, « Participation » ; l'instance est alors retirée des chiffres. `TELEMETRY_URL=` (vide) supprime la question et tout envoi.

## Sécurité

- Clés API (IA et TMDB) chiffrées en AES-256-GCM, liées à leur ligne en base ; jamais renvoyées au navigateur. Le secret vit hors de la base.
- Mots de passe hachés avec scrypt (10 caractères au moins, les plus courants refusés), sessions aléatoires stockées hachées, cookies `HttpOnly` et `SameSite=Strict`.
- Chacun voit ses appareils connectés et peut les déconnecter ; changer d'adresse ou de mot de passe déconnecte les autres appareils. Changer d'adresse, supprimer son compte, télécharger ou restaurer une sauvegarde redemandent le mot de passe.
- Addon Stremio : adresse propre à chaque compte, portant un jeton aléatoire (gardé haché pour la vérification, chiffré pour le réaffichage), désactivable et renouvelable ; il ne sert que des catalogues.
- Portail : identité lue seulement depuis le proxy local, jamais de rattachement d'office par adresse e-mail, session fermée avec celle du portail.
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
