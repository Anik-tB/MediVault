const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env'), quiet: true });

const env = (name, fallback = '') => (process.env[name] ?? '').trim() || fallback;
const number = (name, fallback) => {
  const value = Number(env(name, String(fallback)));
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a number`);
  return value;
};

module.exports = {
  port: number('PORT', 5000),
  host: env('HOST', '127.0.0.1'),
  origins: env('ALLOWED_ORIGINS', 'http://localhost:5173,http://localhost:8081').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean),
  trustProxy: number('TRUST_PROXY', 0),
  timeZone: env('TIME_ZONE', Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'), // decides which day "today" is
  storageDir: path.resolve(__dirname, '..', env('STORAGE_DIR', 'storage')),
  database: env('DATABASE_URL')
    ? { connectionString: env('DATABASE_URL') }
    : {
        host: env('DB_HOST', 'localhost'),
        port: number('DB_PORT', 5432),
        database: env('DB_NAME', 'medivault'),
        user: env('DB_USER', 'postgres'),
        password: env('DB_PASSWORD'),
      },
  firebaseProject: env('FIREBASE_PROJECT_ID'),
  supabase: { url: env('SUPABASE_URL').replace(/\/$/, ''), key: env('SUPABASE_SERVICE_KEY'), bucket: env('SUPABASE_BUCKET', 'prescriptions') },
  gemini: { key: env('GEMINI_API_KEY'), model: env('GEMINI_MODEL', 'gemini-3.5-flash') },
  vatPercent: number('VAT_PERCENT', 5),
  holdDays: number('HOLD_DAYS', 3),
  prescriptionDays: number('PRESCRIPTION_DAYS', 180),
};
