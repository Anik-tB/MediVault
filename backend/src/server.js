const app = require('./app');
const config = require('./config');
const db = require('./db');
const orders = require('./orders');

async function start() {
  db.connect(config.database);
  if (!(await db.one(`SELECT to_regclass('public.medicine_batches') AS t`)).t) {
    console.error('The database is not up to date. Run `npm run migrate` first (make a backup of an existing database).');
    process.exit(1);
  }
  const clean = () => orders.housekeeping().catch((error) => console.error('Housekeeping:', error.message));
  clean();
  setInterval(clean, 5 * 60_000).unref();
  const server = app.listen(config.port, config.host, () => console.log(`MediVault runs on http://${config.host}:${config.port}`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => db.close().then(() => process.exit(0))));
}
start().catch((error) => { console.error('MediVault could not start:', error.message); process.exit(1); });
