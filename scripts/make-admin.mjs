// Donne (ou retire) le rôle d'administrateur à un compte existant, depuis le serveur.
//   npm run make-admin -- personne@exemple.org          (nommer)
//   npm run make-admin -- personne@exemple.org --remove (retirer)
const [email, flag, extra] = process.argv.slice(2);
if (!email || extra !== undefined || (flag !== undefined && flag !== '--remove')) {
  console.error('Usage : npm run make-admin -- adresse@e-mail [--remove]');
  process.exit(1);
}
const { q } = await import('../src/db/index.js');
const user = q.one('SELECT id, email, role FROM users WHERE email = ?', email.trim().toLowerCase());
if (!user) {
  console.error(`Aucun compte avec l'adresse ${email}.`);
  process.exit(1);
}
const role = flag === '--remove' ? 'user' : 'admin';
if (role === 'admin') {
  // Un administrateur n'a pas de contrôle parental et son compte est actif.
  q.run("UPDATE users SET role = 'admin', disabled = 0, max_age = NULL WHERE id = ?", user.id);
} else {
  q.run("UPDATE users SET role = 'user' WHERE id = ?", user.id);
}
console.log(`${user.email} est maintenant ${role === 'admin' ? 'administrateur' : 'utilisateur'}.`);
