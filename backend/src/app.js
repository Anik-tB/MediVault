const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const auth = require('./auth');
const config = require('./config');
const db = require('./db');
const { HttpError } = require('./http');
const patient = require('./routes/patient');
const staff = require('./routes/staff');

const app = express();
app.disable('x-powered-by');
if (config.trustProxy) app.set('trust proxy', config.trustProxy);

app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' });
  const origin = req.headers.origin;
  if (origin && config.origins.includes(origin)) {
    res.set({ 'Access-Control-Allow-Origin': origin, Vary: 'Origin' });
    if (req.method === 'OPTIONS') return res.set({ 'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE', 'Access-Control-Allow-Headers': 'Authorization,Content-Type', 'Access-Control-Max-Age': '600' }).status(204).end();
  }
  next();
});
app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
app.use('/api', express.json({ limit: '200kb' }));

app.get('/api/v1/health', async (_req, res) => {
  try { await db.query('SELECT 1'); res.json({ ok: true, signIn: auth.firebaseOn() ? 'firebase' : 'built-in' }); }
  catch (error) { console.error('Health check:', error.message); res.status(503).json({ ok: false }); }
});
app.use('/api/v1/admin', staff);
app.use('/api/v1', patient.router);
app.use('/api', () => { throw new HttpError(404, 'There is nothing at this address'); });

// The built staff portal, so that one server is enough.
const portal = path.join(__dirname, '../../admin-web/dist');
if (fs.existsSync(path.join(portal, 'index.html'))) {
  app.use((_req, res, next) => {
    res.set('Content-Security-Policy', "default-src 'self'; img-src 'self' blob: data:; frame-src 'self' blob: https://*.firebaseapp.com; style-src 'self' 'unsafe-inline'; script-src 'self' https://apis.google.com; connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com; object-src 'self' blob:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    next();
  });
  app.use(express.static(portal, { index: 'index.html' }));
  app.get('/{*page}', (_req, res) => res.sendFile(path.join(portal, 'index.html')));
}

app.use((error, _req, res, _next) => {
  if (res.headersSent) return res.end();
  if (error instanceof HttpError) return res.status(error.status).json({ error: error.message, ...error.extra });
  if (error.name === 'MulterError') return res.status(400).json({ error: error.code === 'LIMIT_FILE_SIZE' ? 'The file is larger than 8 MB' : 'The upload is not valid' });
  if (error.code === '23505') return res.status(409).json({ error: 'This entry already exists' });
  if (error.code === '40P01' || error.code === '40001') return res.status(409).json({ error: 'Somebody changed this at the same moment. Please try again.' });
  if (error.status >= 400 && error.status < 500) return res.status(error.status).json({ error: error.type === 'entity.too.large' ? 'The request is too large' : 'The request is not valid' });
  console.error(error);
  res.status(500).json({ error: 'Something went wrong on the server. Please try again.' });
});
module.exports = app;
