// npm run create-admin -- email "Full Name"     Creates an administrator, or
// gives an existing account a new password and the administrator role.
const readline = require('node:readline');
const auth = require('../src/auth');
const config = require('../src/config');
const db = require('../src/db');
const http = require('../src/http');

function askHidden(question) {
  if (!process.stdin.isTTY) return new Promise((resolve) => { let s = ''; process.stdin.on('data', (d) => { s += d; }).on('end', () => resolve(s.split('\n')[0])); });
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer); });
    rl._writeToOutput = () => {};
  });
}
(async () => {
  const email = http.email(process.argv[2]), name = process.argv[3] || email.split('@')[0];
  const { hash, salt } = await auth.hashPassword(auth.checkNewPassword(await askHidden('New password (at least 10 characters, not shown): '), email));
  db.connect(config.database);
  await db.query(`INSERT INTO staff_users (full_name, email, role, password_hash, password_salt) VALUES ($1, $2, 'System Administrator', $3, $4)
    ON CONFLICT (email) DO UPDATE SET role = 'System Administrator', is_active = TRUE, password_hash = $3, password_salt = $4, updated_at = NOW()`, [name, email, hash, salt]);
  await db.query('DELETE FROM staff_sessions WHERE staff_id = (SELECT id FROM staff_users WHERE email = $1)', [email]);
  console.log(`${email} is an administrator now.`);
  await db.close();
})().catch((error) => { console.error(error.message); process.exit(1); });
