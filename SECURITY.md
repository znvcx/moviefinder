# Sécurité

Pour signaler une faille, utilise les [alertes de sécurité privées de GitHub](https://github.com/znvcx/moviefinder/security/advisories/new) plutôt qu'un ticket public. Décris le problème, comment le reproduire et son impact.

Seule la dernière version publiée reçoit des correctifs.

Points sensibles connus :

- les clés API (IA et TMDB) sont chiffrées avec un secret qui vit hors de la base (`APP_SECRET` ou `.secret`) ;
- un moteur « compatible OpenAI » peut viser une adresse choisie par l'administrateur ou, si l'instance l'autorise, par chaque personne : l'accès au réseau interne est refusé sauf `ALLOW_PRIVATE_URLS=true`.
