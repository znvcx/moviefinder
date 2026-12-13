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
