// Lecture d'une archive ZIP dans le navigateur (export Letterboxd) : seulement les fichiers texte utiles.
// Sans bibliothèque : le répertoire central du ZIP, puis DecompressionStream pour les fichiers compressés.

const decoder = new TextDecoder();

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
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
  for (let n = 0; n < count && off + 46 <= buffer.byteLength; n++) {
    if (dv.getUint32(off, true) !== 0x02014b50) break;
    const method = dv.getUint16(off + 10, true);
    const size = dv.getUint32(off + 20, true);
    const nameLen = dv.getUint16(off + 28, true);
    const extraLen = dv.getUint16(off + 30, true);
    const commentLen = dv.getUint16(off + 32, true);
    const local = dv.getUint32(off + 42, true);
    const name = decoder.decode(new Uint8Array(buffer, off + 46, nameLen));
    off += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/') || !keep(name)) continue;
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const data = new Uint8Array(buffer, start, size);
    if (method !== 0 && method !== 8) continue;
    out.push({ name, text: decoder.decode(method === 8 ? await inflate(data) : data) });
  }
  return out;
}
