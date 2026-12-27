// Prescriptions are health data: they are never given a public address. They live
// in a private folder, or in a private Supabase bucket when a service key is set.
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const config = require('./config');
const { bad, HttpError } = require('./http');

const KINDS = [
  { type: 'application/pdf', ext: 'pdf', test: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-' },
  { type: 'image/jpeg', ext: 'jpg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { type: 'image/png', ext: 'png', test: (b) => b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) },
  { type: 'image/webp', ext: 'webp', test: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
];
/** The kind is read from the content; the name and type the sender claims are ignored. */
function kindOf(buffer) {
  const kind = KINDS.find((k) => k.test(buffer));
  if (!kind) throw bad('Please choose a photo (JPG, PNG, WebP) or a PDF');
  return kind;
}

const remote = () => Boolean(config.supabase.url && config.supabase.key);
const object = (key) => `${config.supabase.url}/storage/v1/object/${encodeURIComponent(config.supabase.bucket)}/${key.split('/').map(encodeURIComponent).join('/')}`;
const headers = () => ({ Authorization: `Bearer ${config.supabase.key}`, apikey: config.supabase.key });
const local = (key) => {
  if (!/^[\w-]+\.(pdf|jpg|png|webp)$/.test(key)) throw new HttpError(404, 'File not found');
  return path.join(config.storageDir, key);
};

async function save(buffer) {
  const kind = kindOf(buffer);
  const key = `${crypto.randomUUID()}.${kind.ext}`;
  if (remote()) {
    const response = await fetch(object(key), { method: 'POST', headers: { ...headers(), 'Content-Type': kind.type }, body: buffer });
    if (!response.ok) throw new Error(`Supabase storage answered ${response.status}`);
  } else {
    await fs.mkdir(config.storageDir, { recursive: true, mode: 0o700 });
    await fs.writeFile(local(key), buffer, { mode: 0o600, flag: 'wx' });
  }
  return { key, type: kind.type };
}

/** Files of version 1 are known only by their old public address in the same bucket. */
function legacyKey(url) {
  const marker = `/object/public/${config.supabase.bucket}/`;
  if (!remote() || !url || !url.startsWith(config.supabase.url) || !url.includes(marker)) return null;
  return decodeURIComponent(url.split(marker)[1].split('?')[0]);
}
async function read(row) {
  const legacy = row.storage_key ? null : legacyKey(row.storage_url);
  if (!row.storage_key && !legacy) throw new HttpError(404, 'The file of this prescription is not available');
  let buffer;
  if (remote()) {
    const response = await fetch(object(row.storage_key || legacy), { headers: headers() });
    if (!response.ok) throw new HttpError(404, 'The file of this prescription is not available');
    buffer = Buffer.from(await response.arrayBuffer());
  } else {
    buffer = await fs.readFile(local(row.storage_key)).catch(() => { throw new HttpError(404, 'The file of this prescription is not available'); });
  }
  return { buffer, type: kindOf(buffer).type };
}
async function remove(row) {
  const key = row.storage_key || legacyKey(row.storage_url);
  if (!key) return;
  if (remote()) await fetch(object(key), { method: 'DELETE', headers: headers() });
  else await fs.rm(local(key), { force: true });
}
module.exports = { save, read, remove, kindOf };
