const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
for (const key of ['DATABASE_URL', 'FIREBASE_PROJECT_ID', 'GEMINI_API_KEY', 'SUPABASE_URL', 'SUPABASE_SERVICE_KEY']) process.env[key] = ' ';
const config = require('../src/config');
const db = require('../src/db');
const sample = require('../scripts/sample-data');
const http = require('../src/http');

/** A server with fresh sample data. TEST_DATABASE_URL runs it on a real PostgreSQL (its tables are dropped!). */
async function start({ fill = true, before } = {}) {
  config.storageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'medivault-test-'));
  const url = process.env.TEST_DATABASE_URL;
  db.connect(url ? { connectionString: url } : { embedded: true });
  if (url) await db.script('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  if (before) await before(db);
  await db.migrate();
  const ids = fill ? await sample.fill() : {};
  http.resetLimits();
  const server = await new Promise((resolve) => { const s = require('../src/app').listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url2, { token, body, form, headers = {}, raw } = {}) => {
    const response = await fetch(`${base}/api/v1${url2}`, { method, headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers }, body: form ?? (body === undefined ? raw : JSON.stringify(body)) });
    const type = response.headers.get('content-type') || '';
    return { status: response.status, headers: response.headers, body: type.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer()) };
  };
  const as = (token) => Object.fromEntries(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => [m.toLowerCase(), (u, body, more) => call(m, u, { token, body, ...more })]));
  const staff = async (name) => as((await call('POST', '/admin/auth/login', { body: { email: `${name}@medivault.test`, password: sample.PASSWORD } })).body.token);
  const patient = async (email = 'patient@medivault.test') => as((await call('POST', '/auth/login', { body: { email, password: sample.PASSWORD } })).body.token);
  const newPatient = async (email, more = {}) => as((await call('POST', '/auth/register', { body: { email, fullName: 'New Person', password: sample.PASSWORD, ...more } })).body.token);
  const upload = (who, buffer = sample.samplePdf(['SAMPLE']), name = 'rx.pdf', type = 'application/pdf') => { const form = new FormData(); form.append('prescription', new Blob([buffer], { type }), name); return who.post('/prescriptions', undefined, { form }); };
  const stop = async () => { await new Promise((r) => { server.close(r); server.closeAllConnections(); }); await db.close(); fs.rmSync(config.storageDir, { recursive: true, force: true }); };
  return { base, call, as, staff, patient, newPatient, upload, ids, db, config, stop, PASSWORD: sample.PASSWORD };
}
module.exports = { start };
