// A version 1 database, exactly as its migration files made it, is upgraded in place.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { start } = require('./helper');

test('version 1 data survives the upgrade and the gaps are closed', async () => {
  const salt = 'ab'.repeat(16), hash = crypto.pbkdf2Sync('old-password-1', salt, 120000, 64, 'sha512').toString('hex');
  const s = await start({ fill: false, before: async (db) => {
    await db.script(fs.readFileSync(path.join(__dirname, 'version1.sql'), 'utf8'));
    await db.query(`INSERT INTO staff_users (full_name, email, role, password_hash, password_salt) VALUES ('Boss', 'boss@example.com', 'System Administrator', $1, $2), ('Self Made', 'self@example.com', 'Pharmacist', $1, $2)`, [hash, salt]);
  } });
  try {
    const m = await s.db.one(`SELECT m.price, m.dose_interval_days, v.stock, v.next_expiry FROM medicines m JOIN medicine_stock v ON v.medicine_id = m.id WHERE m.name = 'Metformin'`);
    assert.deepEqual(m, { price: 45, dose_interval_days: 5, stock: 500, next_expiry: '2090-06-30' });
    assert.equal((await s.db.one(`SELECT data_type t FROM information_schema.columns WHERE table_name = 'orders' AND column_name = 'created_at'`)).t, 'timestamp with time zone');
    assert.match((await s.db.one(`SELECT clinical_description d FROM drug_interactions`)).d, /INR during and after/);
    assert.deepEqual((await s.db.all('SELECT title FROM notifications')).map((n) => n.title), ['Real one']);
    assert.equal((await s.db.one('SELECT total_amount t FROM orders')).t, 47.25);
    const login = (email) => s.call('POST', '/admin/auth/login', { body: { email, password: 'old-password-1' } });
    assert.equal((await login('self@example.com')).status, 403);
    assert.equal((await login('boss@example.com')).status, 200);
    assert.equal((await login('boss@example.com')).status, 200); // now with the stronger hash
    assert.match((await s.db.one(`SELECT password_hash h FROM staff_users WHERE email = 'boss@example.com'`)).h, /^s2\$/);
    await s.db.migrate(); // again: nothing doubles
    assert.equal((await s.db.one(`SELECT SUM(quantity)::int q FROM medicine_batches`)).q, 520);
  } finally { await s.stop(); }
});
