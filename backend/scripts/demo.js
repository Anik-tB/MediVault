// A complete MediVault with invented data and its own database in memory.
// Nothing is kept: stop it and everything is gone.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
for (const key of ['DATABASE_URL', 'FIREBASE_PROJECT_ID', 'SUPABASE_URL', 'SUPABASE_SERVICE_KEY']) process.env[key] = ' ';
const config = require('../src/config');
const db = require('../src/db');
config.storageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'medivault-demo-'));

(async () => {
  db.connect({ embedded: true });
  await db.migrate();
  const sample = require('./sample-data');
  await sample.activity(await sample.fill());
  const app = require('../src/app');
  const server = app.listen(config.port, config.host, () => {
    console.log(`MediVault demo: http://${config.host}:${config.port}`);
    console.log(`  Staff:   admin@medivault.test, pharmacist@medivault.test, assistant@medivault.test`);
    console.log(`  Patient: patient@medivault.test      Password for all: ${sample.PASSWORD}`);
  });
  const stop = () => { fs.rmSync(config.storageDir, { recursive: true, force: true }); server.close(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
})().catch((error) => { console.error(error); process.exit(1); });
