// Lecture d'une archive ZIP dans le navigateur (export Letterboxd) : seulement les fichiers texte utiles.
// Sans bibliothèque : le répertoire central du ZIP, puis DecompressionStream pour les fichiers compressés.

const decoder = new TextDecoder();
const MAX_ENTRY_BYTES = 20 * 1024 * 1024;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
const CORRUPT = 'Cette archive ZIP est incomplète ou corrompue.';

async function inflate(bytes, maxBytes) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      let chunk;
      try {
        chunk = await reader.read();
      } catch {
        // Flux deflate invalide ou tronqué : message clair plutôt que l'erreur brute du navigateur.
        throw new Error(CORRUPT);
      }
      const { done, value } = chunk;
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("L'archive ZIP dépasse la taille maximale autorisée.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/** Fichiers de l'archive dont le nom passe le filtre, en texte : [{ name, text }]. */
export async function unzip(buffer, keep = () => true) {
  const dv = new DataView(buffer);
  let end = -1;
  for (let i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 65_557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error("Cette archive ZIP est illisible.");
  const count = dv.getUint16(end + 10, true);
  let off = dv.getUint32(end + 16, true);
  const out = [];
  let totalExtracted = 0;
  for (let n = 0; n < count; n++) {
    if (off + 46 > buffer.byteLength || dv.getUint32(off, true) !== 0x02014b50) throw new Error(CORRUPT);
    const method = dv.getUint16(off + 10, true);
    const size = dv.getUint32(off + 20, true);
    const nameLen = dv.getUint16(off + 28, true);
    const extraLen = dv.getUint16(off + 30, true);
    const commentLen = dv.getUint16(off + 32, true);
    const local = dv.getUint32(off + 42, true);
    if (off + 46 + nameLen > buffer.byteLength) throw new Error(CORRUPT);
    const name = decoder.decode(new Uint8Array(buffer, off + 46, nameLen));
    off += 46 + nameLen + extraLen + commentLen;
    if (off > buffer.byteLength) throw new Error(CORRUPT);
    if (name.endsWith('/') || !keep(name)) continue;
    if (local + 30 > buffer.byteLength || dv.getUint32(local, true) !== 0x04034b50) throw new Error(CORRUPT);
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    if (start + size > buffer.byteLength) throw new Error(CORRUPT);
    if (method !== 0 && method !== 8) continue;
    const data = new Uint8Array(buffer, start, size);
    const remaining = MAX_TOTAL_BYTES - totalExtracted;
    const maxForEntry = Math.min(MAX_ENTRY_BYTES, remaining);
    if (method === 0 && data.byteLength > maxForEntry) throw new Error("L'archive ZIP dépasse la taille maximale autorisée.");
    const raw = method === 8 ? await inflate(data, maxForEntry) : data;
    totalExtracted += raw.byteLength;
    out.push({ name, text: decoder.decode(raw) });
  }
  return out;
}
