class HttpError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}
const bad = (message, extra) => new HttpError(400, message, extra);
const notFound = (what) => new HttpError(404, `${what} not found`);

// ---- reading request values
function text(value, name, { max = 255, required = false } = {}) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') throw bad(`${name} must be text`);
  const clean = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim();
  if (!clean && required) throw bad(`${name} is required`);
  if (clean.length > max) throw bad(`${name} must be ${max} characters or less`);
  return clean || null;
}
function integer(value, name, { min = 0, max = 1_000_000 } = {}) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) throw bad(`${name} must be a whole number between ${min} and ${max}`);
  return n;
}
function money(value, name) {
  const n = Number(value);
  if (value === '' || value === null || !Number.isFinite(n) || n < 0 || n > 1_000_000) throw bad(`${name} must be an amount of 0 or more`);
  return Math.round(n * 100) / 100;
}
function bool(value, name) {
  if (typeof value !== 'boolean') throw bad(`${name} must be true or false`);
  return value;
}
function date(value, name, { required = false } = {}) {
  const clean = text(value, name, { max: 10, required });
  if (!clean) return null;
  const parsed = new Date(`${clean}T00:00:00Z`);
  if (!/^\d{4}-\d\d-\d\d$/.test(clean) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== clean) throw bad(`${name} must be a date like 2027-05-31`);
  return clean;
}
function oneOf(value, name, allowed) {
  if (!allowed.includes(value)) throw bad(`${name} must be one of: ${allowed.join(', ')}`);
  return value;
}
function email(value) {
  const clean = text(value, 'Email address', { required: true }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) throw bad('Enter a valid email address');
  return clean;
}
const id = (value, name = 'Id') => integer(value, name, { min: 1, max: Number.MAX_SAFE_INTEGER });
/** Text for ILIKE where % and _ mean themselves. */
const like = (value) => `%${value.replace(/[\\%_]/g, '\\$&')}%`;

// ---- limits, kept in this process
const limiters = [];
function limit(max, minutes, keyOf = (req) => req.ip) {
  const hits = new Map();
  limiters.push(hits);
  return (req, res, next) => {
    const now = Date.now();
    if (hits.size > 5000) for (const [key, entry] of hits) if (entry.until < now) hits.delete(key);
    const key = keyOf(req);
    let entry = hits.get(key);
    if (!entry || entry.until < now) hits.set(key, entry = { count: 0, until: now + minutes * 60_000 });
    if (++entry.count > max) {
      res.set('Retry-After', String(Math.ceil((entry.until - now) / 1000)));
      throw new HttpError(429, 'Too many attempts. Please wait a few minutes and try again.');
    }
    next();
  };
}
const resetLimits = () => limiters.forEach((hits) => hits.clear());

function csv(rows, columns) {
  const cell = (value) => {
    let s = value === null || value === undefined ? '' : value instanceof Date ? value.toISOString() : String(value);
    if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`; // a spreadsheet must not run it
    return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return `\ufeff${[columns, ...rows.map((row) => columns.map((c) => row[c]))].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}
/** A small CSV reader: quotes, commas and line breaks inside quotes. */
function parseCsv(source) {
  const rows = []; let row = [], cell = '', quoted = false;
  const s = source.replace(/^\ufeff/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
    else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.some((c) => c.trim()));
  if (!head) return [];
  const names = head.map((h) => h.trim().toLowerCase());
  return body.map((r) => Object.fromEntries(names.map((n, i) => [n, (r[i] ?? '').trim()])));
}

/** Today in the time zone of the pharmacy, as YYYY-MM-DD. */
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: require('./config').timeZone, dateStyle: 'short' }).format(new Date());

module.exports = { today, HttpError, bad, notFound, text, integer, money, bool, date, oneOf, email, id, like, limit, resetLimits, csv, parseCsv };
