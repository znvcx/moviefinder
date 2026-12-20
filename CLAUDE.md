# Règles de travail

Lire `docs/ARCHITECTURE.md` et `CONTRIBUTING.md`.

## Changelog : à chaque commit

Avant tout commit, rédiger un résumé et l'ajouter à la page « Change Logs » :

    node scripts/changelog.mjs "Résumé du changement"

puis inclure `public/changelog.json` dans le même commit.

- Pas technique : dire sur quoi on a travaillé, pour une personne qui utilise l'application.
- Assez vague, mais on comprend l'amélioration ou la modification. Une phrase.
- Aucun nom de fichier, de fonction ou de bibliothèque. Pour la sécurité, ne jamais décrire la faille.
- En français, au tutoiement, sans tiret cadratin.
- Un changement invisible a aussi son résumé (« Un peu de ménage en coulisses. »).

À la publication d'une version : `node scripts/changelog.mjs --release X.Y.Z` (ce commit n'a pas besoin d'autre résumé).
Si rien n'est en attente, `--release` crée lui-même l'entrée « Un peu de ménage en coulisses. » : le journal suit toujours le numéro de `package.json`.

## Panneau de configuration (administration)

À chaque ajout de nouvelle fonctionnalité ou de comportement paramétrable (seuil, limite, délai, texte affiché, option visuelle, activation/désactivation d'un module, URL d'intégration, secret, etc.), **l'ajouter au panneau de configuration dynamique** :

- Déclarer le paramètre dans `src/services/config-schema.js` (domaine, type, libellé clair en français, description, valeur par défaut, contraintes de validation, `public` / `secret`).
- Lire sa valeur via `getSetting(key)` côté serveur et `cfg(key)` côté client (avec valeur par défaut en fallback dans `public/js/config.js` si `public: true`).
- Ne jamais exposer de secret en clair (`secret: true` : chiffré en base, masqué dans les réponses, l'audit et l'export JSON).
- L'interface d'administration (`public/js/views/admin-config.js`) génère automatiquement le contrôle adapté depuis le schéma.
