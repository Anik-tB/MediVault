// One small interface over PostgreSQL (`pg`) and, for the demo and the tests,
// PGlite: the same PostgreSQL running inside this process.
const fs = require('node:fs');
const path = require('node:path');

const config = require('./config');

const zone = () => { if (!/^[\w/+-]+$/.test(config.timeZone)) throw new Error('TIME_ZONE is not valid'); return config.timeZone; };
const NUMBER_TYPES = [20, 1700]; // bigint, numeric
let driver = null;

function postgres({ plainTime, ...options }) {
  const { Pool, types } = require('pg');
  const parsers = { getTypeParser: (oid, format) => {
    if (NUMBER_TYPES.includes(oid)) return Number;
    if (oid === 1082) return (value) => value; // dates stay 'YYYY-MM-DD'
    return types.getTypeParser(oid, format);
  } };
  const pool = new Pool({ ...options, types: parsers, ...(!plainTime && { onConnect: (client) => client.query(`SET TIME ZONE '${zone()}'`) }) });
  pool.on('error', (error) => console.error('Database connection lost:', error.message));
  return {
    query: (text, params) => pool.query(text, params),
    script: (text) => pool.query(text),
    async tx(work) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await work((text, params) => client.query(text, params));
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

function embedded(directory) {
  const { PGlite } = require('@electric-sql/pglite');
  const parsers = { 20: Number, 1700: Number, 1082: (value) => value };
  const lite = new PGlite({ dataDir: directory, parsers });
  const ready = lite.exec(`SET TIME ZONE '${zone()}'`);
  const shape = (result) => ({ rows: result.rows, rowCount: result.rows.length || result.affectedRows || 0 });
  return {
    query: async (text, params) => { await ready; return shape(await lite.query(text, params)); },
    script: (text) => lite.exec(text),
    tx: (work) => lite.transaction((t) => work(async (text, params) => shape(await t.query(text, params)))),
    close: () => lite.close(),
  };
}

const active = () => {
  if (!driver) throw new Error('The database is not open yet');
  return driver;
};

module.exports = {
  connect(options) { driver = options.embedded ? embedded(options.directory) : postgres(options); },
  query: (text, params) => active().query(text, params),
  tx: (work) => active().tx(work),
  script: (text) => active().script(text),
  async one(text, params) { return (await active().query(text, params)).rows[0] ?? null; },
  async all(text, params) { return (await active().query(text, params)).rows; },
  migrate: () => active().script(fs.readFileSync(path.join(__dirname, '../database/schema.sql'), 'utf8')),
  async close() { if (driver) { const d = driver; driver = null; await d.close(); } },
};
