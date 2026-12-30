// Essayer MovieFinder sans clé TMDB : un faux TMDB (données d'exemple) et l'application qui s'y branche.
//   npm run mock   puis   http://127.0.0.1:3000
import { spawn } from 'node:child_process';
import path from 'node:path';
import { startMockTmdb } from './mock-tmdb.mjs';

const root = path.resolve(import.meta.dirname, '..');
const tmdb = await startMockTmdb(3998);
const base = 'http://127.0.0.1:3998';
console.log(`Faux TMDB sur ${base}`);

const app = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    DATA_DIR: process.env.DATA_DIR || path.join(root, 'data-mock'),
    TMDB_API_KEY: 'mock',
    TMDB_BASE_URL: base,
    TMDB_IMAGE_BASE: `${base}/t/p`,
    ALLOW_PRIVATE_URLS: 'true',
    TELEMETRY_URL: '',
  },
});
const stop = () => {
  app.kill();
  tmdb.close();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
app.on('exit', () => process.exit(0));
