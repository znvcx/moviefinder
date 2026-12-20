// Tient public/changelog.json, la source de la page « Change Logs ».
//   node scripts/changelog.mjs "Résumé simple du changement"   à chaque commit
//   node scripts/changelog.mjs --release 0.3.0                 à la publication d'une version
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FILE = fileURLToPath(new URL('../public/changelog.json', import.meta.url));
const QUIET = 'Un peu de ménage en coulisses.';
const today = () => new Date().toLocaleDateString('sv-SE');

/** Ajoute un résumé aux nouveautés pas encore publiées (version null, en tête). */
export function addEntry(releases, text, date = today()) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) throw new Error('Résumé vide.');
  const pending = releases[0]?.version === null ? releases[0] : null;
  if (!pending) return [{ version: null, date, changes: [clean] }, ...releases];
  const changes = pending.changes.includes(clean) ? pending.changes : [clean, ...pending.changes];
  return [{ ...pending, date, changes }, ...releases.slice(1)];
}

/** Donne un numéro aux nouveautés en attente. */
export function release(releases, version, date = today()) {
  if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) throw new Error('Version attendue au format X.Y.Z.');
  if (releases.some((r) => r.version === version)) return releases;
  // Rien en attente : la publication a quand même son entrée, pour que la page et le numéro restent d'accord.
  if (releases[0]?.version !== null) return [{ version, date, changes: [QUIET] }, ...releases];
  return [{ ...releases[0], version, date }, ...releases.slice(1)];
}

export function update(change, file = FILE) {
  const next = change(JSON.parse(fs.readFileSync(file, 'utf8')));
  fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [first, second] = process.argv.slice(2);
  try {
    update((releases) => (first === '--release' ? release(releases, second) : addEntry(releases, first)));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
