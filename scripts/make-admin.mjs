// Donne (ou retire) le rôle d'administrateur à un compte existant, depuis le serveur.
//   npm run make-admin -- personne@exemple.org          (nommer)
//   npm run make-admin -- personne@exemple.org --remove (retirer)
const [email, flag] = process.argv.slice(2);
if (!email) {
  console.error('Usage : npm run make-admin -- adresse@e-mail [--remove]');
  process.exit(1);
}
const { q } = await import('../src/db/index.js');
const user = q.one('SELECT id, email, role FROM users WHERE email = ?', email.toLowerCase());
if (!user) {
  console.error(`Aucun compte avec l'adresse ${email}.`);
  process.exit(1);
}
const role = flag === '--remove' ? 'user' : 'admin';
q.run('UPDATE users SET role = ?, disabled = 0 WHERE id = ?', role, user.id);
console.log(`${user.email} est maintenant ${role === 'admin' ? 'administrateur' : 'utilisateur'}.`);
