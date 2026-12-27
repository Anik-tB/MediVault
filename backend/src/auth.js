const crypto = require('node:crypto');
const { promisify } = require('node:util');
const config = require('./config');
const db = require('./db');
const { HttpError, bad } = require('./http');

const scrypt = promisify(crypto.scrypt);
const pbkdf2 = promisify(crypto.pbkdf2);
const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('hex');
const ROLES = ['System Administrator', 'Pharmacist', 'Assistant'];

function same(a, b) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function checkNewPassword(password, ...personal) {
  if (typeof password !== 'string' || password.length < 10) throw bad('Use a password of at least 10 characters');
  if (password.length > 200) throw bad('The password is too long');
  const low = password.toLowerCase();
  if (new Set(low).size < 5 || personal.some((p) => p && p.length > 3 && low === p.toLowerCase())) throw bad('This password is too easy to guess');
  return password;
}
async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return { salt, hash: `s2$${(await scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 128 << 20 })).toString('hex')}` };
}
// Also understands the PBKDF2 hashes of version 1. An unknown account costs the same time.
async function verifyPassword(password, hash, salt) {
  if (typeof password !== 'string' || password.length > 200) return false;
  if (hash && !hash.startsWith('s2$')) return /^[0-9a-f]{128}$/.test(hash) && same((await pbkdf2(password, salt, 120000, 64, 'sha512')).toString('hex'), hash);
  const made = `s2$${(await scrypt(password, salt || 'none', 64, { N: 32768, r: 8, p: 1, maxmem: 128 << 20 })).toString('hex')}`;
  return Boolean(hash) && same(made, hash);
}
function bearer(req) {
  const match = /^Bearer ([\w.\-]+)$/.exec(req.headers.authorization || '');
  if (!match) throw new HttpError(401, 'Please sign in');
  return match[1];
}

// ---- Firebase (optional). Google signs the tokens; its public certificates are
// enough to check them, so this server needs no secret service account key.
const CERTIFICATES = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let certificates = { until: 0, keys: {} };
const firebaseOn = () => Boolean(config.firebaseProject);
async function firebaseClaims(token) {
  const [head, body, signature, extra] = token.split('.');
  if (!signature || extra !== undefined) throw new Error('not a token');
  const read = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  const { alg, kid } = read(head);
  if (certificates.until < Date.now()) {
    const response = await fetch(CERTIFICATES, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new HttpError(503, 'Google sign-in cannot be checked right now. Please try again.');
    const seconds = Number(/max-age=(\d+)/.exec(response.headers.get('cache-control') || '')?.[1] || 3600);
    certificates = { until: Date.now() + seconds * 1000, keys: await response.json() };
  }
  if (alg !== 'RS256' || !Object.hasOwn(certificates.keys, kid)) throw new Error('unknown key');
  if (!crypto.verify('RSA-SHA256', Buffer.from(`${head}.${body}`), new crypto.X509Certificate(certificates.keys[kid]).publicKey, Buffer.from(signature, 'base64url'))) throw new Error('bad signature');
  const claims = read(body), now = Date.now() / 1000, project = config.firebaseProject;
  if (claims.aud !== project || claims.iss !== `https://securetoken.google.com/${project}`) throw new Error('other project');
  if (!(claims.exp > now) || !(claims.iat <= now + 60) || !(claims.auth_time <= now + 60)) throw new Error('expired');
  if (typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 128) throw new Error('no user');
  return claims;
}
async function checkedFirebaseUser(token) {
  let claims;
  try { claims = await firebaseClaims(token); } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(401, 'Your sign-in has expired. Please sign in again.');
  }
  if (!claims.email) throw new HttpError(401, 'This account has no email address');
  return { uid: claims.sub, email: claims.email.toLowerCase(), name: claims.name || '', verified: claims.email_verified === true };
}

// ---- patients
async function firebasePatient(claims) {
  const known = await db.one('SELECT * FROM users WHERE firebase_uid = $1', [claims.uid]);
  if (known) return known;
  // An address that was typed but never confirmed proves nothing, so it may not
  // take over a record that is already here.
  const sameEmail = await db.one('SELECT * FROM users WHERE LOWER(email) = $1', [claims.email]);
  if (sameEmail) {
    if (!claims.verified) throw new HttpError(403, 'Please confirm your email address first, then sign in again.', { code: 'verify_email' });
    if (sameEmail.firebase_uid) throw new HttpError(409, 'This email address already has another sign-in. Please ask the pharmacy.');
    return db.one('UPDATE users SET firebase_uid = $1, updated_at = NOW() WHERE id = $2 RETURNING *', [claims.uid, sameEmail.id]);
  }
  return db.one(`INSERT INTO users (firebase_uid, email, full_name) VALUES ($1, $2, $3)
                 ON CONFLICT (firebase_uid) DO UPDATE SET email = users.email RETURNING *`,
    [claims.uid, claims.email, claims.name || claims.email.split('@')[0]]);
}
async function patient(req, _res, next) {
  const token = bearer(req);
  if (/^[0-9a-f]{64}$/.test(token)) {
    req.user = await db.one(`SELECT u.* FROM patient_sessions s JOIN users u ON u.firebase_uid = s.user_id
                             WHERE s.token_hash = $1 AND s.expires_at > NOW()`, [sha256(token)]);
    req.tokenHash = sha256(token);
  } else if (firebaseOn()) {
    req.user = await firebasePatient(await checkedFirebaseUser(token));
  }
  if (!req.user) throw new HttpError(401, 'Please sign in again');
  req.uid = req.user.firebase_uid;
  next();
}
async function openPatientSession(uid) {
  const token = newToken();
  await db.query(`INSERT INTO patient_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, NOW() + INTERVAL '30 days')`, [sha256(token), uid]);
  return token;
}

// ---- staff
async function staff(req, _res, next) {
  const token = bearer(req);
  const row = await db.one(`SELECT u.*, s.id AS session_id FROM staff_sessions s JOIN staff_users u ON u.id = s.staff_id
                            WHERE s.token_hash = $1 AND s.expires_at > NOW() AND u.is_active`, [sha256(token)]);
  if (!row) throw new HttpError(401, 'Your session has ended. Please sign in again.');
  req.staff = row;
  next();
}
async function openStaffSession(staffId) {
  const token = newToken();
  const row = await db.one(`INSERT INTO staff_sessions (staff_id, token_hash, expires_at) VALUES ($1, $2, NOW() + INTERVAL '12 hours') RETURNING expires_at`, [staffId, sha256(token)]);
  return { token, expiresAt: row.expires_at };
}
const allow = (...roles) => (req, _res, next) => {
  if (!roles.includes(req.staff.role)) throw new HttpError(403, `Only a ${roles.map((r) => r.toLowerCase()).join(' or ')} can do this`);
  next();
};
const adminOnly = allow('System Administrator');
const pharmacist = allow('Pharmacist', 'System Administrator');

const audit = (req, action, target, detail = null, query = db.query) =>
  query('INSERT INTO audit_log (staff_id, staff_name, action, target, detail) VALUES ($1, $2, $3, $4, $5)',
    [req.staff.id, req.staff.full_name, action, target, detail]);

// ---- one-time codes: 12 characters without look-alikes, about 59 bits
async function createCode(kind, email, { role = null, by = null, hours = 48 } = {}) {
  const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const code = Array.from({ length: 12 }, () => letters[crypto.randomInt(letters.length)]).join('').replace(/(.{4})(?=.)/g, '$1-');
  await db.query('DELETE FROM one_time_codes WHERE kind = $1 AND email = $2', [kind, email]);
  const row = await db.one(`INSERT INTO one_time_codes (code_hash, kind, email, role, created_by, expires_at)
                            VALUES ($1, $2, $3, $4, $5, NOW() + $6 * INTERVAL '1 hour') RETURNING expires_at`,
  [sha256(code), kind, email, role, by, hours]);
  return { code, expiresAt: row.expires_at };
}
async function useCode(query, kind, email, code) {
  const clean = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/(.{4})(?=.)/g, '$1-');
  const { rows } = await query('DELETE FROM one_time_codes WHERE code_hash = $1 AND kind = $2 AND email = $3 AND expires_at > NOW() RETURNING role', [sha256(clean), kind, email]);
  if (!rows[0]) throw bad('This code is wrong or has expired. Ask for a new one.');
  return rows[0];
}

module.exports = { ROLES, sha256, checkNewPassword, hashPassword, verifyPassword, firebaseOn, checkedFirebaseUser, patient, openPatientSession, staff, openStaffSession, adminOnly, pharmacist, audit, createCode, useCode };
