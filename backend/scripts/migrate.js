const config = require('../src/config');
const db = require('../src/db');
(async () => {
  // Version 1 stored times in the zone of the database, so read them in that zone.
  db.connect({ ...config.database, plainTime: true });
  await db.migrate();
  const admin = await db.one(`SELECT 1 FROM staff_users WHERE role = 'System Administrator' AND is_active`);
  const off = await db.all('SELECT email FROM staff_users WHERE NOT is_active');
  console.log('The database is up to date.');
  if (!admin) console.log('There is no administrator yet: npm run create-admin -- you@example.com "Your Name"');
  if (off.length) console.log(`Switched-off staff accounts (an administrator can switch them on under "Team"): ${off.map((s) => s.email).join(', ')}`);
  await db.close();
})().catch((error) => { console.error('Migration failed, nothing was changed:', error.message); process.exit(1); });
