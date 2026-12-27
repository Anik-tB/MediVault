const crypto = require('node:crypto');
const express = require('express');
const multer = require('multer');
const auth = require('../auth');
const config = require('../config');
const db = require('../db');
const orders = require('../orders');
const safety = require('../safety');
const storage = require('../storage');
const h = require('../http');

const router = express.Router();
const BLOOD = ['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const signInLimit = [h.limit(30, 15), h.limit(8, 15, (req) => `m:${String(req.body?.email).toLowerCase()}`)];
const uploadLimit = h.limit(15, 60, (req) => `up:${req.uid}`);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 1, fields: 5, fieldSize: 4000 } });

const profile = (u) => ({
  id: u.id, email: u.email, fullName: u.full_name || '', phone: u.phone || '', bloodGroup: u.blood_group || '', allergies: u.allergies || '',
  createdAt: u.created_at, builtInPassword: Boolean(u.password_hash),
});

// ---- accounts of this server (used when Firebase is not set up)
router.post('/auth/register', h.limit(10, 60), async (req, res) => {
  if (auth.firebaseOn()) throw new h.HttpError(403, 'Please use the sign-up of the app');
  const email = h.email(req.body?.email);
  const fullName = h.text(req.body?.fullName, 'Name', { max: 150, required: true });
  const phone = h.text(req.body?.phone, 'Phone number', { max: 30 });
  const { hash, salt } = await auth.hashPassword(auth.checkNewPassword(req.body?.password, email));
  const user = await db.one(`INSERT INTO users (firebase_uid, email, full_name, phone, password_hash) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (email) DO NOTHING RETURNING *`,
    [`mv_${crypto.randomUUID()}`, email, fullName, phone, `${salt}:${hash}`]);
  if (!user) throw new h.HttpError(409, 'There is already an account with this email address');
  res.status(201).json({ token: await auth.openPatientSession(user.firebase_uid), profile: profile(user) });
});
router.post('/auth/login', ...signInLimit, async (req, res) => {
  const user = await db.one('SELECT * FROM users WHERE LOWER(email) = $1', [h.email(req.body?.email)]);
  const [salt, hash] = (user?.password_hash || '').split(':');
  if (!await auth.verifyPassword(req.body?.password, hash, salt)) throw new h.HttpError(401, 'Email or password is incorrect');
  res.json({ token: await auth.openPatientSession(user.firebase_uid), profile: profile(user) });
});
router.post('/auth/reset', ...signInLimit, async (req, res) => {
  const email = h.email(req.body?.email);
  const { hash, salt } = await auth.hashPassword(auth.checkNewPassword(req.body?.password, email));
  await db.tx(async (query) => {
    await auth.useCode(query, 'patient_reset', email, req.body?.code);
    await query('DELETE FROM patient_sessions WHERE user_id = (SELECT firebase_uid FROM users WHERE email = $1)', [email]);
    await query('UPDATE users SET password_hash = $1, updated_at = NOW() WHERE email = $2', [`${salt}:${hash}`, email]);
  });
  res.json({ message: 'Your new password is set. You can sign in now.' });
});

// ---- the catalogue is public
router.get('/medicines', async (req, res) => {
  const where = ['m.is_active'], params = [];
  const search = h.text(req.query.search, 'Search', { max: 80 });
  const category = h.text(req.query.category, 'Category', { max: 100 });
  if (search) { params.push(h.like(search)); where.push(`(m.name ILIKE $${params.length} OR m.ingredient ILIKE $${params.length} OR m.category ILIKE $${params.length} OR m.description ILIKE $${params.length})`); }
  if (category && category !== 'All') { params.push(category); where.push(`m.category = $${params.length}`); }
  const [rows, categories] = await Promise.all([
    db.all(`SELECT m.*, s.stock FROM medicines m JOIN medicine_stock s ON s.medicine_id = m.id WHERE ${where.join(' AND ')} ORDER BY m.name LIMIT 300`, params),
    db.all('SELECT DISTINCT category FROM medicines WHERE is_active AND category IS NOT NULL ORDER BY category'),
  ]);
  res.json({ categories: categories.map((c) => c.category), medicines: rows.map(medicine) });
});
const medicine = (m) => ({
  id: m.id, name: m.name, rx: Boolean(m.rx), category: m.category || 'Other', description: m.description || '', price: m.price, packSize: m.pack_size || '',
  ingredient: safety.describe(m).ingredient, maxPerOrder: m.max_per_order,
  availability: m.stock < 1 ? 'out' : m.stock <= 10 ? 'few' : 'yes', left: Math.min(m.stock, 10),
});

router.use(auth.patient);
router.post('/auth/logout', async (req, res) => {
  if (req.tokenHash) await db.query('DELETE FROM patient_sessions WHERE token_hash = $1', [req.tokenHash]);
  res.json({ message: 'Signed out' });
});
router.post('/auth/password', ...signInLimit, async (req, res) => {
  const [salt, hash] = (req.user.password_hash || '').split(':');
  if (!hash) throw h.bad('Your password belongs to your Firebase account');
  if (!await auth.verifyPassword(req.body?.currentPassword, hash, salt)) throw h.bad('Your current password is not right');
  const next = await auth.hashPassword(auth.checkNewPassword(req.body?.newPassword, req.user.email));
  await db.query('UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2', [`${next.salt}:${next.hash}`, req.user.id]);
  await db.query('DELETE FROM patient_sessions WHERE user_id = $1 AND token_hash <> $2', [req.uid, req.tokenHash]);
  res.json({ message: 'Password changed. Other devices were signed out.' });
});

// ---- profile
router.get('/profile', (req, res) => res.json({ profile: profile(req.user), knownAllergies: safety.allergyList(req.user.allergies) }));
router.patch('/profile', async (req, res) => {
  const b = req.body || {}, u = req.user;
  const value = (key, old, read) => (b[key] === undefined ? old : read(b[key]));
  const row = await db.one(`UPDATE users SET full_name = $1, phone = $2, blood_group = $3, allergies = $4, updated_at = NOW() WHERE id = $5 RETURNING *`, [
    value('fullName', u.full_name, (v) => h.text(v, 'Name', { max: 150, required: true })),
    value('phone', u.phone, (v) => h.text(v, 'Phone number', { max: 30 })),
    value('bloodGroup', u.blood_group, (v) => h.oneOf(v || '', 'Blood group', BLOOD) || null),
    value('allergies', u.allergies, (v) => h.text(v, 'Allergies', { max: 500 })), u.id]);
  res.json({ message: 'Profile saved', profile: profile(row), knownAllergies: safety.allergyList(row.allergies) });
});
const settings = (s) => ({ orderAlerts: s?.order_alerts ?? true, stockAlerts: s?.low_stock_alerts ?? true, refillReminders: s?.expiry_alerts ?? true, theme: s?.theme ?? 'system' });
router.get('/settings', async (req, res) => res.json({ settings: settings(await db.one('SELECT * FROM user_settings WHERE user_id = $1', [req.uid])) }));
router.patch('/settings', async (req, res) => {
  const now = settings(await db.one('SELECT * FROM user_settings WHERE user_id = $1', [req.uid])), b = req.body || {};
  for (const key of ['orderAlerts', 'stockAlerts', 'refillReminders']) if (b[key] !== undefined) now[key] = h.bool(b[key], key);
  if (b.theme !== undefined) now.theme = h.oneOf(b.theme, 'theme', ['light', 'dark', 'system']);
  await db.query(`INSERT INTO user_settings (user_id, order_alerts, low_stock_alerts, expiry_alerts, theme) VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT (user_id) DO UPDATE SET order_alerts = $2, low_stock_alerts = $3, expiry_alerts = $4, theme = $5, updated_at = NOW()`,
  [req.uid, now.orderAlerts, now.stockAlerts, now.refillReminders, now.theme]);
  res.json({ settings: now });
});

// ---- cart
async function cart(user) {
  const items = await db.all(orders.CART, [user.firebase_uid]);
  const findings = items.length ? await orders.safetyCheck(db.query, user, items) : [];
  return {
    items: items.map((i) => ({ id: i.cart_item_id, medicineId: i.medicine_id, name: i.name, rx: Boolean(i.rx), category: i.category, packSize: i.pack_size || '', price: i.price, quantity: i.quantity,
      max: Math.min(i.max_per_order, Math.max(i.stock, 1)), problem: !i.is_active ? 'No longer offered' : i.stock < 1 ? 'Out of stock' : i.stock < i.quantity ? `Only ${i.stock} left` : '' })),
    ...orders.totals(items), findings, needsPrescription: items.some((i) => i.rx),
  };
}
router.get('/cart', async (req, res) => res.json(await cart(req.user)));
router.post('/cart', async (req, res) => {
  const medicineId = h.id(req.body?.medicineId, 'Medicine');
  const quantity = h.integer(req.body?.quantity ?? 1, 'Quantity', { min: 1, max: 100 });
  const m = await db.one('SELECT m.name, m.max_per_order, s.stock FROM medicines m JOIN medicine_stock s ON s.medicine_id = m.id WHERE m.id = $1 AND m.is_active', [medicineId]);
  if (!m) throw h.notFound('Medicine');
  if (m.stock < 1) throw new h.HttpError(409, `${m.name} is out of stock`);
  await db.query(`INSERT INTO cart_items (user_id, medicine_id, quantity) VALUES ($1, $2, LEAST($3::int, $4::int))
    ON CONFLICT (user_id, medicine_id) DO UPDATE SET quantity = LEAST(cart_items.quantity + $3::int, $4::int)`, [req.uid, medicineId, quantity, Math.min(m.max_per_order, m.stock)]);
  res.json(await cart(req.user));
});
router.patch('/cart/:id', async (req, res) => {
  const quantity = h.integer(req.body?.quantity, 'Quantity', { min: 1, max: 100 });
  const { rowCount } = await db.query(`UPDATE cart_items c SET quantity = LEAST($1::int, m.max_per_order) FROM medicines m WHERE m.id = c.medicine_id AND c.id = $2 AND c.user_id = $3 RETURNING c.id`, [quantity, h.id(req.params.id), req.uid]);
  if (!rowCount) throw h.notFound('Item');
  res.json(await cart(req.user));
});
router.delete('/cart/:id', async (req, res) => {
  await db.query('DELETE FROM cart_items WHERE id = $1 AND user_id = $2', [h.id(req.params.id), req.uid]);
  res.json(await cart(req.user));
});
router.delete('/cart', async (req, res) => { await db.query('DELETE FROM cart_items WHERE user_id = $1', [req.uid]); res.json(await cart(req.user)); });

router.get('/watches', async (req, res) => res.json({ medicineIds: (await db.all('SELECT medicine_id FROM stock_watches WHERE user_id = $1', [req.uid])).map((w) => w.medicine_id) }));
router.put('/watches/:id', async (req, res) => {
  const { rowCount } = await db.query('INSERT INTO stock_watches (user_id, medicine_id) SELECT $1::varchar, id FROM medicines WHERE id = $2 AND is_active ON CONFLICT DO NOTHING RETURNING medicine_id', [req.uid, h.id(req.params.id)]);
  res.json({ message: rowCount ? 'We tell you when it is back' : 'Already on your list' });
});
router.delete('/watches/:id', async (req, res) => { await db.query('DELETE FROM stock_watches WHERE user_id = $1 AND medicine_id = $2', [req.uid, h.id(req.params.id)]); res.json({ message: 'Removed' }); });

// ---- prescriptions
async function prescription(p) {
  const outdated = Boolean(p.valid_until && p.valid_until < h.today());
  return {
    id: p.id, number: orders.rxNo(p.id), fileName: p.file_name, fileType: p.file_type, status: ['submitted', 'under_review'].includes(p.status) ? 'pending' : outdated ? 'outdated' : p.status,
    note: p.review_notes || '', doctorName: p.doctor_name || '', validUntil: p.valid_until, createdAt: p.created_at, reviewedAt: p.reviewed_at, hasFile: Boolean(p.storage_key || p.storage_url),
    items: p.status === 'approved' ? await orders.coverage(db.query, p.id) : [],
  };
}
router.get('/prescriptions', async (req, res) => {
  const rows = await db.all('SELECT * FROM prescriptions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100', [req.uid]);
  res.json({ prescriptions: await Promise.all(rows.map(prescription)) });
});
router.post('/prescriptions', uploadLimit, upload.single('prescription'), async (req, res) => {
  if (!req.file) throw h.bad('Please choose a photo or a PDF of the prescription');
  const waiting = await db.one(`SELECT COUNT(*)::int n FROM prescriptions WHERE user_id = $1 AND status IN ('submitted', 'under_review')`, [req.uid]);
  if (waiting.n >= 10) throw new h.HttpError(409, '10 of your prescriptions are still waiting for the pharmacist');
  const patientName = h.text(req.body?.patientName, 'Patient name', { max: 150 });
  const note = h.text(req.body?.medicinesText, 'Medicines', { max: 1000 });
  const file = await storage.save(req.file.buffer);
  const name = Buffer.from(req.file.originalname, 'latin1').toString('utf8').replace(/[^\p{L}\p{N} ._()-]/gu, '_').slice(-120) || 'prescription';
  const row = await db.one(`INSERT INTO prescriptions (user_id, file_name, file_type, file_size_bytes, storage_key, status, patient_name, patient_email, medicines_text)
    VALUES ($1, $2, $3, $4, $5, 'submitted', $6, $7, $8) RETURNING *`, [req.uid, name, file.type, req.file.size, file.key, patientName || req.user.full_name, req.user.email, note]);
  res.status(201).json({ prescription: await prescription(row) });
});
async function ownPrescription(req) {
  const row = await db.one('SELECT * FROM prescriptions WHERE id = $1 AND user_id = $2', [h.id(req.params.id), req.uid]);
  if (!row) throw h.notFound('Prescription');
  return row;
}
function sendFile(res, row, { buffer, type }) {
  res.set({ 'Content-Type': type, 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(row.file_name)}`, 'Cache-Control': 'private, no-store' }).send(buffer);
}
router.get('/prescriptions/:id/file', async (req, res) => { const row = await ownPrescription(req); sendFile(res, row, await storage.read(row)); });
router.delete('/prescriptions/:id', async (req, res) => {
  const row = await ownPrescription(req);
  if (await db.one('SELECT 1 FROM orders WHERE prescription_id = $1', [row.id])) throw new h.HttpError(409, 'An order uses this prescription, so the pharmacy has to keep it');
  await db.query('DELETE FROM prescriptions WHERE id = $1', [row.id]);
  await storage.remove(row);
  res.json({ message: 'Prescription deleted' });
});
/** Puts what is still open on an approved prescription into the cart. */
router.post('/prescriptions/:id/to-cart', async (req, res) => {
  const row = await ownPrescription(req);
  if (row.status !== 'approved') throw new h.HttpError(409, 'The pharmacist has not approved this prescription yet');
  let added = 0;
  for (const item of await orders.coverage(db.query, row.id)) {
    if (!item.left) continue;
    const { rowCount } = await db.query(`INSERT INTO cart_items (user_id, medicine_id, quantity)
      SELECT $1::varchar, m.id, LEAST($3::int, m.max_per_order, s.stock) FROM medicines m JOIN medicine_stock s ON s.medicine_id = m.id WHERE m.id = $2 AND m.is_active AND s.stock > 0
      ON CONFLICT (user_id, medicine_id) DO UPDATE SET quantity = EXCLUDED.quantity RETURNING id`, [req.uid, item.medicineId, item.left]);
    added += rowCount;
  }
  if (!added) throw new h.HttpError(409, 'Nothing on this prescription can be ordered right now');
  res.json(await cart(req.user));
});

// ---- orders
const ITEMS = `SELECT i.*, m.is_active FROM order_items i LEFT JOIN medicines m ON m.id = i.medicine_id WHERE i.order_id = ANY($1) ORDER BY i.id`;
async function orderList(where, params) {
  const rows = await db.all(`SELECT * FROM orders WHERE ${where} ORDER BY created_at DESC LIMIT 100`, params);
  const items = await db.all(ITEMS, [rows.map((r) => r.id)]);
  return rows.map((o) => ({
    id: o.id, number: orders.orderNo(o.id), status: o.status, label: orders.LABELS[o.status] || o.status, createdAt: o.created_at, pickupTime: o.pickup_time, holdUntil: o.hold_until, reason: o.rejection_reason || '',
    pickupCode: o.status === 'ready_for_pickup' ? o.pickup_code : null, total: o.total_amount ?? 0, prescription: o.prescription_id ? orders.rxNo(o.prescription_id) : null, warnings: o.warnings || [],
    canCancel: ['pending_pickup', 'preparing'].includes(o.status),
    items: items.filter((i) => i.order_id === o.id).map((i) => ({ medicineId: i.medicine_id, name: i.medicine_name, quantity: i.quantity, price: i.unit_price ?? 0, rx: i.rx, available: Boolean(i.is_active) })),
  }));
}
router.get('/orders', async (req, res) => res.json({ orders: await orderList('user_id = $1', [req.uid]) }));
router.post('/orders', h.limit(20, 60, (req) => `order:${req.uid}`), async (req, res) => {
  const b = req.body || {};
  const order = await orders.place(req.user, {
    prescriptionId: b.prescriptionId ? h.id(b.prescriptionId, 'Prescription') : null, acknowledged: b.acknowledged === true, note: h.text(b.note, 'Note', { max: 500 }),
  });
  res.status(201).json({ order: (await orderList('id = $1', [order.id]))[0] });
});
router.delete('/orders/:id', async (req, res) => { await orders.step.cancel(h.id(req.params.id), req.uid); res.json({ message: 'Order cancelled' }); });
router.post('/orders/:id/again', async (req, res) => {
  const { rows } = await db.query(`INSERT INTO cart_items (user_id, medicine_id, quantity)
    SELECT o.user_id, m.id, LEAST(SUM(i.quantity)::int, m.max_per_order, s.stock) FROM orders o JOIN order_items i ON i.order_id = o.id JOIN medicines m ON m.id = i.medicine_id JOIN medicine_stock s ON s.medicine_id = m.id
    WHERE o.id = $1 AND o.user_id = $2 AND m.is_active AND s.stock > 0 GROUP BY o.user_id, m.id, s.stock
    ON CONFLICT (user_id, medicine_id) DO UPDATE SET quantity = EXCLUDED.quantity RETURNING id`, [h.id(req.params.id), req.uid]);
  if (!rows.length) throw new h.HttpError(409, 'None of these medicines can be ordered right now');
  res.json(await cart(req.user));
});

// ---- home and notifications
router.get('/dashboard', async (req, res) => {
  const [summary, recent] = await Promise.all([
    db.one(`SELECT (SELECT COUNT(*)::int FROM orders WHERE user_id = $1 AND status = ANY($2)) AS open_orders,
      (SELECT COUNT(*)::int FROM orders WHERE user_id = $1 AND status = 'ready_for_pickup') AS ready,
      (SELECT COALESCE(SUM(quantity), 0)::int FROM cart_items WHERE user_id = $1) AS cart,
      (SELECT COUNT(*)::int FROM prescriptions WHERE user_id = $1 AND status IN ('submitted', 'under_review')) AS waiting,
      (SELECT COUNT(*)::int FROM notifications WHERE user_id = $1 AND NOT is_read) AS unread`, [req.uid, orders.OPEN]),
    orderList('user_id = $1', [req.uid]),
  ]);
  res.json({ name: req.user.full_name, openOrders: summary.open_orders, ready: summary.ready, cartItems: summary.cart, waitingPrescriptions: summary.waiting, unread: summary.unread, allergiesKnown: Boolean(req.user.allergies), recent: recent.slice(0, 3) });
});
router.get('/notifications', async (req, res) => res.json({
  notifications: (await db.all('SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 100', [req.uid])).map((n) => ({ id: n.id, type: n.type, title: n.title, message: n.message, isRead: n.is_read, createdAt: n.created_at })),
}));
router.patch('/notifications/read-all', async (req, res) => { await db.query('UPDATE notifications SET is_read = TRUE WHERE user_id = $1', [req.uid]); res.json({ message: 'Done' }); });

// ---- own data
router.get('/my-data', async (req, res) => {
  const files = await db.all('SELECT * FROM prescriptions WHERE user_id = $1 ORDER BY id', [req.uid]);
  res.set('Content-Disposition', 'attachment; filename="medivault-my-data.json"').json({
    exportedAt: new Date(), profile: profile(req.user), prescriptions: await Promise.all(files.map(prescription)), orders: await orderList('user_id = $1', [req.uid]),
  });
});
router.delete('/account', async (req, res) => {
  if (req.body?.confirm !== req.user.email) throw h.bad('Please type your email address to confirm');
  const open = await db.one('SELECT 1 FROM orders WHERE user_id = $1 AND status = ANY($2)', [req.uid, orders.OPEN]);
  if (open) throw new h.HttpError(409, 'Please pick up or cancel your open orders first');
  const files = await db.all('SELECT * FROM prescriptions WHERE user_id = $1', [req.uid]);
  await db.tx(async (query) => {
    // What was handed over stays in the books, without the person.
    await query(`UPDATE orders SET user_id = 'deleted', prescription_id = NULL, patient_note = NULL, warnings = '[]' WHERE user_id = $1`, [req.uid]);
    for (const table of ['prescriptions', 'cart_items', 'user_settings']) await query(`DELETE FROM ${table} WHERE user_id = $1`, [req.uid]);
    await query('DELETE FROM users WHERE firebase_uid = $1', [req.uid]);
  });
  await Promise.allSettled(files.map(storage.remove));
  res.json({ message: 'Your account and your prescriptions were deleted' });
});

module.exports = { router, sendFile, orderList };
