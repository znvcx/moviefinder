# Contribuer

Merci ! Quelques repères :

- `npm run mock` lance l'application avec un faux TMDB : aucune clé n'est nécessaire pour travailler sur l'interface.
- `npm test` doit passer. Une correction de bug vient si possible avec un test.
- Pas d'étape de compilation : le code du navigateur est servi tel quel (modules JavaScript natifs). Pas de nouvelle dépendance sans bonne raison.
- L'interface est en français, au tutoiement, sans tiret cadratin.
- Tout ce qui vient de l'extérieur (TMDB, réponse d'un modèle, saisie) est échappé avant affichage (`esc()`), et validé côté serveur.
- Chaque commit ajoute un résumé non technique à la page « Change Logs » : `node scripts/changelog.mjs "…"`, puis committe `public/changelog.json` avec le reste (règles dans `CLAUDE.md`).
- Toute nouvelle fonctionnalité ou réglage paramétrable doit être déclaré dans `src/services/config-schema.js` afin d'apparaître dans le panneau de configuration de l'administration (règles dans `CLAUDE.md`).
