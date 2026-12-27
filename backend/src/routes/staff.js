const express = require('express');
const ai = require('../ai');
const auth = require('../auth');
const config = require('../config');
const db = require('../db');
const orders = require('../orders');
const safety = require('../safety');
const stock = require('../stock');
const storage = require('../storage');
const h = require('../http');
const { sendFile } = require('./patient');

const router = express.Router();
const { adminOnly, pharmacist, audit } = auth;
const signInLimit = [h.limit(30, 15), h.limit(8, 15, (req) => `s:${String(req.body?.email).toLowerCase()}`)];
const DEPARTMENT = 'Pharmacy & Dispensary';

const staffView = (s) => ({
  id: s.id, fullName: s.full_name, email: s.email, employeeId: s.employee_id || '', phone: s.phone || '', department: s.department || '', role: s.role, isActive: s.is_active,
  notificationSettings: { orderAlerts: s.order_alerts, lowStockAlerts: s.low_stock_alerts, expiryAlerts: s.expiry_alerts },
  appearance: { theme: s.theme, sidebarDensity: s.sidebar_density }, createdAt: s.created_at,
});
async function signedIn(res, row, status = 200) {
  const session = await auth.openStaffSession(row.id);
  res.status(status).json({ ...session, staff: staffView(row) });
}

// ---- signing in. There is no open sign-up: an administrator invites.
router.get('/auth/options', (_req, res) => res.json({ google: auth.firebaseOn() }));
router.post('/auth/login', ...signInLimit, async (req, res) => {
  const row = await db.one('SELECT * FROM staff_users WHERE LOWER(email) = $1', [h.email(req.body?.email)]);
  if (!await auth.verifyPassword(req.body?.password, row?.password_hash, row?.password_salt)) throw new h.HttpError(401, 'Email or password is incorrect');
  if (!row.is_active) throw new h.HttpError(403, 'This account is switched off. An administrator can switch it on.');
  if (!row.password_hash.startsWith('s2$')) { // stronger hash than version 1 used
    const next = await auth.hashPassword(req.body.password);
    await db.query('UPDATE staff_users SET password_hash = $1, password_salt = $2 WHERE id = $3', [next.hash, next.salt, row.id]);
  }
  await signedIn(res, row);
});
router.post('/auth/firebase-login', ...signInLimit, async (req, res) => {
  if (!auth.firebaseOn()) throw new h.HttpError(503, 'Google sign-in is not set up');
  const claims = await auth.checkedFirebaseUser(h.text(req.body?.idToken, 'Token', { max: 5000, required: true }));
  // Anybody can type a colleague's address into Firebase; only a confirmed one counts.
  if (!claims.verified) throw new h.HttpError(403, 'Please confirm this email address first');
  const row = await db.one('SELECT * FROM staff_users WHERE LOWER(email) = $1 AND is_active', [claims.email]);
  if (!row) throw new h.HttpError(403, 'This email address does not belong to an active staff account');
  await signedIn(res, row);
});
router.post('/auth/join', ...signInLimit, async (req, res) => {
  const b = req.body || {}, email = h.email(b.email);
  const fullName = h.text(b.fullName, 'Full name', { max: 150, required: true });
  const next = await auth.hashPassword(auth.checkNewPassword(b.password, email));
  const row = await db.tx(async (query) => {
    const { role } = await auth.useCode(query, 'staff_invite', email, b.code);
    const { rows } = await query(`INSERT INTO staff_users (full_name, email, employee_id, phone, department, role, password_hash, password_salt) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [fullName, email, h.text(b.employeeId, 'Employee ID', { max: 50 }), h.text(b.phone, 'Phone number', { max: 30 }), h.text(b.department, 'Department', { max: 120 }) || DEPARTMENT, role, next.hash, next.salt]);
    return rows[0];
  });
  await signedIn(res, row, 201);
});
router.post('/auth/reset', ...signInLimit, async (req, res) => {
  const email = h.email(req.body?.email);
  const next = await auth.hashPassword(auth.checkNewPassword(req.body?.password, email));
  await db.tx(async (query) => {
    await auth.useCode(query, 'staff_reset', email, req.body?.code);
    await query('UPDATE staff_users SET password_hash = $1, password_salt = $2, updated_at = NOW() WHERE LOWER(email) = $3', [next.hash, next.salt, email]);
    await query('DELETE FROM staff_sessions WHERE staff_id IN (SELECT id FROM staff_users WHERE LOWER(email) = $1)', [email]);
  });
  res.json({ message: 'Your new password is set. You can sign in now.' });
});

router.use(auth.staff);
router.get('/auth/me', (req, res) => res.json({ staff: staffView(req.staff), readingOn: ai.on(), vatPercent: config.vatPercent }));
router.post('/auth/logout', async (req, res) => { await db.query('DELETE FROM staff_sessions WHERE id = $1', [req.staff.session_id]); res.json({ message: 'Signed out' }); });

// ---- overview
const NEAR = `INTERVAL '90 days'`;
router.get('/dashboard', async (_req, res) => {
  const [s, alerts, days, top, waiting] = await Promise.all([
    db.one(`SELECT (SELECT COUNT(*)::int FROM medicines WHERE is_active) medicines,
      (SELECT COUNT(*)::int FROM medicines m JOIN medicine_stock s ON s.medicine_id = m.id WHERE m.is_active AND s.stock <= m.reorder_level) low,
      (SELECT COUNT(*)::int FROM medicine_batches WHERE quantity > 0 AND expiry_date <= CURRENT_DATE + ${NEAR}) expiring,
      (SELECT COUNT(*)::int FROM orders WHERE status = 'pending_pickup') pending, (SELECT COUNT(*)::int FROM orders WHERE status = 'preparing') preparing,
      (SELECT COUNT(*)::int FROM orders WHERE status = 'ready_for_pickup') ready,
      (SELECT COUNT(*)::int FROM prescriptions WHERE status IN ('submitted', 'under_review')) prescriptions,
      (SELECT COALESCE(SUM(total_amount), 0) FROM orders WHERE status = 'completed' AND COALESCE(completed_at, updated_at) >= DATE_TRUNC('month', NOW())) AS month`),
    db.all(`SELECT m.id, m.name, s.stock, m.reorder_level, s.expired, s.next_expiry FROM medicines m JOIN medicine_stock s ON s.medicine_id = m.id
      WHERE m.is_active AND (s.stock <= m.reorder_level OR s.expired > 0 OR s.next_expiry <= CURRENT_DATE + ${NEAR}) ORDER BY (s.expired > 0) DESC, s.stock, s.next_expiry LIMIT 8`),
    db.all(`SELECT d::date AS day, (SELECT COUNT(*)::int FROM orders WHERE created_at::date = d::date) orders, (SELECT COUNT(*)::int FROM prescriptions WHERE created_at::date = d::date) prescriptions
      FROM generate_series(CURRENT_DATE - 13, CURRENT_DATE, INTERVAL '1 day') d ORDER BY d`),
    db.all(`SELECT i.medicine_name AS name, SUM(i.quantity)::int AS sold FROM order_items i JOIN orders o ON o.id = i.order_id
      WHERE o.status = 'completed' AND o.created_at > NOW() - INTERVAL '90 days' GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 6`),
    orderRows(`o.status IN ('pending_pickup', 'preparing')`, [], 'o.created_at', 6),
  ]);
  res.json({
    summary: { medicines: s.medicines, lowStock: s.low, expiring: s.expiring, pending: s.pending, preparing: s.preparing, ready: s.ready, prescriptions: s.prescriptions, monthTotal: s.month },
    alerts: alerts.map((a) => ({ id: a.id, name: a.name, stock: a.stock, reorderLevel: a.reorder_level, expired: a.expired, nextExpiry: a.next_expiry })), days, top, waiting,
  });
});
router.get('/counts', async (req, res) => {
  const c = await db.one(`SELECT (SELECT COUNT(*)::int FROM orders WHERE status = 'pending_pickup') orders, (SELECT COUNT(*)::int FROM prescriptions WHERE status IN ('submitted', 'under_review')) prescriptions,
    (SELECT COUNT(*)::int FROM medicines m JOIN medicine_stock s ON s.medicine_id = m.id WHERE m.is_active AND s.stock <= m.reorder_level) low,
    (SELECT COUNT(*)::int FROM medicine_batches WHERE quantity > 0 AND expiry_date <= CURRENT_DATE + ${NEAR}) expiring`);
  const s = req.staff;
  res.json({ orders: s.order_alerts ? c.orders : 0, prescriptions: s.order_alerts ? c.prescriptions : 0, inventory: (s.low_stock_alerts ? c.low : 0) + (s.expiry_alerts ? c.expiring : 0) });
});

// ---- medicines and stock
const MEDICINES = `SELECT m.*, s.stock AS on_shelf, s.expired, s.next_expiry, (SELECT COUNT(*)::int FROM drug_interactions r WHERE m.id IN (r.medicine_a_id, r.medicine_b_id)) AS rules
  FROM medicines m JOIN medicine_stock s ON s.medicine_id = m.id`;
const medicineView = (m) => ({
  id: m.id, name: m.name, category: m.category || '', description: m.description || '', stock: m.on_shelf, expired: m.expired, nextExpiry: m.next_expiry, rx: Boolean(m.rx), price: m.price,
  doseIntervalDays: m.dose_interval_days, ingredient: m.ingredient || '', drugClass: m.drug_class || '', understoodAs: (({ ingredient, drugClass }) => ({ ingredient, drugClass }))(safety.describe(m)),
  packSize: m.pack_size || '', maxPerOrder: m.max_per_order, reorderLevel: m.reorder_level, isActive: m.is_active, rules: m.rules,
  status: m.on_shelf < 1 ? 'out_of_stock' : m.on_shelf <= m.reorder_level ? 'low_stock' : 'in_stock',
});
router.get('/medicines', async (req, res) => {
  const where = [], params = [];
  const search = h.text(req.query.search, 'Search', { max: 80 }), category = h.text(req.query.category, 'Category', { max: 100 }), status = h.text(req.query.status, 'Status', { max: 20 });
  where.push(status === 'hidden' ? 'NOT m.is_active' : 'm.is_active');
  if (search) { params.push(h.like(search)); where.push(`(m.name ILIKE $${params.length} OR m.ingredient ILIKE $${params.length} OR m.category ILIKE $${params.length})`); }
  if (category) { params.push(category); where.push(`m.category = $${params.length}`); }
  const filter = { in_stock: 's.stock > m.reorder_level', low_stock: 's.stock > 0 AND s.stock <= m.reorder_level', out_of_stock: 's.stock < 1', expiring: `(s.expired > 0 OR s.next_expiry <= CURRENT_DATE + ${NEAR})` }[status];
  if (filter) where.push(filter);
  const [rows, categories] = await Promise.all([db.all(`${MEDICINES} WHERE ${where.join(' AND ')} ORDER BY m.name`, params), db.all('SELECT DISTINCT category FROM medicines WHERE category IS NOT NULL ORDER BY 1')]);
  res.json({ medicines: rows.map(medicineView), categories: categories.map((c) => c.category) });
});
function readMedicine(b, old = {}) {
  const v = (key, column, read) => (b[key] === undefined && old.id ? old[column] : read(b[key]));
  return [
    v('name', 'name', (x) => h.text(x, 'Medicine name', { required: true })), v('category', 'category', (x) => h.text(x, 'Category', { max: 100, required: true })),
    v('description', 'description', (x) => h.text(x, 'Description', { max: 2000 })), v('rx', 'rx', (x) => h.bool(x ?? false, 'Prescription required')), v('price', 'price', (x) => h.money(x, 'Price')),
    v('doseIntervalDays', 'dose_interval_days', (x) => h.integer(x ?? 0, 'Days one pack lasts', { max: 365 })), v('ingredient', 'ingredient', (x) => h.text(x, 'Substance', { max: 150 })),
    v('drugClass', 'drug_class', (x) => h.text(x, 'Group', { max: 80 })), v('packSize', 'pack_size', (x) => h.text(x, 'Pack size', { max: 80 })),
    v('maxPerOrder', 'max_per_order', (x) => h.integer(x ?? 10, 'Most per order', { min: 1, max: 100 })), v('reorderLevel', 'reorder_level', (x) => h.integer(x ?? 50, 'Reorder level', { max: 100000 })),
    v('isActive', 'is_active', (x) => h.bool(x ?? true, 'Offered')),
  ];
}
const COLUMNS = ['name', 'category', 'description', 'rx', 'price', 'dose_interval_days', 'ingredient', 'drug_class', 'pack_size', 'max_per_order', 'reorder_level', 'is_active'];
const insertMedicine = (query, values) => query(`INSERT INTO medicines (${COLUMNS}) VALUES (${COLUMNS.map((_, i) => `$${i + 1}`)}) RETURNING id`, values).then((r) => r.rows[0].id);
router.post('/medicines', pharmacist, async (req, res) => {
  const values = readMedicine(req.body || {});
  if (await db.one('SELECT 1 FROM medicines WHERE LOWER(name) = LOWER($1)', [values[0]])) throw new h.HttpError(409, `${values[0]} is already in the list`);
  const id = await insertMedicine(db.query, values);
  await audit(req, 'medicine added', values[0]);
  res.status(201).json({ id, message: `${values[0]} added. Now register the first delivery.` });
});
router.patch('/medicines/:id', pharmacist, async (req, res) => {
  const id = h.id(req.params.id), old = await db.one('SELECT * FROM medicines WHERE id = $1', [id]);
  if (!old) throw h.notFound('Medicine');
  const values = readMedicine(req.body || {}, old);
  if (await db.one('SELECT 1 FROM medicines WHERE LOWER(name) = LOWER($1) AND id <> $2', [values[0], id])) throw new h.HttpError(409, `${values[0]} is already in the list`);
  await db.query(`UPDATE medicines SET ${COLUMNS.map((c, i) => `${c} = $${i + 1}`)} WHERE id = $${COLUMNS.length + 1}`, [...values, id]);
  const changed = COLUMNS.filter((c, i) => String(old[c] ?? '') !== String(values[i] ?? '')).map((c) => `${c}: ${old[c] ?? '–'} → ${values[COLUMNS.indexOf(c)] ?? '–'}`);
  if (changed.length) await audit(req, 'medicine changed', values[0], changed.join('; ').slice(0, 1000));
  res.json({ message: `${values[0]} saved` });
});
router.get('/medicines/:id/stock', async (req, res) => {
  const id = h.id(req.params.id);
  const [batches, movements] = await Promise.all([
    db.all('SELECT id, batch_no AS "batchNo", expiry_date AS "expiryDate", quantity, (expiry_date <= CURRENT_DATE) AS expired FROM medicine_batches WHERE medicine_id = $1 AND quantity > 0 ORDER BY expiry_date NULLS LAST', [id]),
    db.all('SELECT v.id, v.batch_no AS "batchNo", v.change, v.reason, v.order_id AS "orderId", v.note, v.created_at AS "createdAt", s.full_name AS staff FROM stock_movements v LEFT JOIN staff_users s ON s.id = v.staff_id WHERE v.medicine_id = $1 ORDER BY v.id DESC LIMIT 40', [id]),
  ]);
  res.json({ batches, movements, reasons: stock.REASONS });
});
router.post('/medicines/:id/stock', async (req, res) => {
  const b = req.body || {}, medicineId = h.id(req.params.id), m = await db.one('SELECT name FROM medicines WHERE id = $1', [medicineId]);
  if (!m) throw h.notFound('Medicine');
  if (b.reason !== 'delivery' && req.staff.role === 'Assistant') throw new h.HttpError(403, 'Only a pharmacist can correct the stock');
  const amount = h.integer(b.amount, 'Number of packs', { min: -100000, max: 100000 });
  if (!amount) throw h.bad('The number of packs cannot be 0');
  const batchNo = h.text(b.batchNo, 'Batch number', { max: 60, required: true });
  await db.tx((query) => stock.change(query, { medicineId, batchNo, expiry: h.date(b.expiryDate, 'Expiry date'), amount, reason: b.reason, staffId: req.staff.id, note: h.text(b.note, 'Note', { max: 300 }) }));
  await audit(req, `stock: ${b.reason}`, m.name, `${amount > 0 ? '+' : ''}${amount}, batch ${batchNo}`);
  res.json({ message: `Stock of ${m.name} updated` });
});
/** CSV with name, category, price and optionally the other columns; a batch column adds stock for new medicines. */
router.post('/medicines/import', pharmacist, express.text({ type: 'text/csv', limit: '2mb' }), async (req, res) => {
  const rows = h.parseCsv(typeof req.body === 'string' ? req.body : '');
  if (!rows.length) throw h.bad('The file is empty');
  if (rows.length > 5000) throw h.bad('At most 5000 lines at once');
  const missing = ['name', 'category', 'price'].filter((c) => !(c in rows[0]));
  if (missing.length) throw h.bad(`These columns are missing: ${missing.join(', ')}`);
  let added = 0, changed = 0;
  await db.tx(async (query) => {
    for (const [i, r] of rows.entries()) {
      try {
        const { rows: [old] } = await query('SELECT * FROM medicines WHERE LOWER(name) = LOWER($1)', [r.name]);
        const body = { name: r.name, category: r.category, price: r.price };
        for (const [column, key] of [['description', 'description'], ['ingredient', 'ingredient'], ['group', 'drugClass'], ['pack_size', 'packSize']]) if (r[column]) body[key] = r[column];
        if (r.rx) body.rx = /^(1|yes|true|rx)$/i.test(r.rx);
        for (const [column, key] of [['days_per_pack', 'doseIntervalDays'], ['max_per_order', 'maxPerOrder'], ['reorder_level', 'reorderLevel']]) if (r[column]) body[key] = Number(r[column]);
        if (old) { await query(`UPDATE medicines SET ${COLUMNS.map((c, n) => `${c} = $${n + 1}`)} WHERE id = $${COLUMNS.length + 1}`, [...readMedicine(body, old), old.id]); changed++; continue; }
        const medicineId = await insertMedicine(query, readMedicine(body)); added++;
        if (Number(r.stock) > 0) await stock.change(query, { medicineId, batchNo: r.batch || 'IMPORT', expiry: h.date(r.expiry_date, 'expiry_date', { required: true }), amount: h.integer(r.stock, 'stock', { min: 1 }), reason: 'delivery', staffId: req.staff.id, note: 'CSV import' });
      } catch (error) { if (error instanceof h.HttpError) throw h.bad(`Line ${i + 2}: ${error.message}. Nothing was imported.`); throw error; }
    }
  });
  await audit(req, 'medicines imported', null, `${added} new, ${changed} changed`);
  res.json({ message: `${added} new, ${changed} updated` });
});

// ---- interaction rules
router.get('/interactions', async (req, res) => {
  const search = h.text(req.query.search, 'Search', { max: 80 }), severity = h.text(req.query.severity, 'Severity', { max: 20 });
  const rows = await db.all(`SELECT r.id, r.severity, r.clinical_description AS "clinicalDescription", r.medicine_a_id AS "medicineAId", r.medicine_b_id AS "medicineBId", a.name AS "medicineAName", b.name AS "medicineBName", r.updated_at AS "updatedAt"
    FROM drug_interactions r JOIN medicines a ON a.id = r.medicine_a_id JOIN medicines b ON b.id = r.medicine_b_id
    WHERE ($1::text IS NULL OR r.severity = $1) AND ($2::text IS NULL OR a.name ILIKE $2 OR b.name ILIKE $2 OR r.clinical_description ILIKE $2)
    ORDER BY CASE r.severity WHEN 'severe' THEN 1 WHEN 'moderate' THEN 2 ELSE 3 END, a.name`, [severity, search && h.like(search)]);
  res.json({ interactions: rows, medicines: await db.all('SELECT id, name FROM medicines ORDER BY name') });
});
async function readRule(b, own = 0) {
  const a = h.id(b?.medicineAId, 'First medicine'), c = h.id(b?.medicineBId, 'Second medicine');
  if (a === c) throw h.bad('Choose two different medicines');
  if ((await db.one('SELECT COUNT(*)::int n FROM medicines WHERE id IN ($1, $2)', [a, c])).n !== 2) throw h.notFound('Medicine');
  if (await db.one('SELECT 1 FROM drug_interactions WHERE id <> $3 AND ((medicine_a_id = $1 AND medicine_b_id = $2) OR (medicine_a_id = $2 AND medicine_b_id = $1))', [a, c, own])) throw new h.HttpError(409, 'There is already a rule for these two medicines');
  return [a, c, h.oneOf(b.severity, 'Severity', ['mild', 'moderate', 'severe']), h.text(b.clinicalDescription, 'Description', { max: 2000, required: true })];
}
router.post('/interactions', pharmacist, async (req, res) => {
  const values = await readRule(req.body);
  const row = await db.one('INSERT INTO drug_interactions (medicine_a_id, medicine_b_id, severity, clinical_description) VALUES ($1, $2, $3, $4) RETURNING id', values);
  await audit(req, 'interaction rule added', `rule ${row.id}`, values[2]);
  res.status(201).json({ id: row.id, message: 'Rule added' });
});
router.patch('/interactions/:id', pharmacist, async (req, res) => {
  const id = h.id(req.params.id), values = await readRule(req.body, id);
  const { rowCount } = await db.query('UPDATE drug_interactions SET medicine_a_id = $1, medicine_b_id = $2, severity = $3, clinical_description = $4, updated_at = NOW() WHERE id = $5 RETURNING id', [...values, id]);
  if (!rowCount) throw h.notFound('Rule');
  await audit(req, 'interaction rule changed', `rule ${id}`, values[2]);
  res.json({ message: 'Rule saved' });
});
router.delete('/interactions/:id', pharmacist, async (req, res) => {
  const id = h.id(req.params.id), row = await db.one('DELETE FROM drug_interactions WHERE id = $1 RETURNING clinical_description', [id]);
  if (!row) throw h.notFound('Rule');
  await audit(req, 'interaction rule deleted', `rule ${id}`, row.clinical_description.slice(0, 300));
  res.json({ message: 'Rule deleted' });
});

// ---- orders
async function orderRows(where, params, sort = 'o.created_at DESC', max = 200) {
  const rows = await db.all(`SELECT o.*, u.full_name, u.email, u.phone, u.allergies, p.status AS rx_status FROM orders o LEFT JOIN users u ON u.firebase_uid = o.user_id LEFT JOIN prescriptions p ON p.id = o.prescription_id
    WHERE ${where} ORDER BY ${sort} LIMIT ${max}`, params);
  const items = await db.all('SELECT i.*, m.category FROM order_items i LEFT JOIN medicines m ON m.id = i.medicine_id WHERE i.order_id = ANY($1) ORDER BY i.id', [rows.map((r) => r.id)]);
  return rows.map((o) => ({
    id: o.id, displayId: orders.orderNo(o.id), status: o.status, statusLabel: orders.LABELS[o.status] || o.status, createdAt: o.created_at, pickupTime: o.pickup_time, holdUntil: o.hold_until,
    patientId: o.user_id, patientName: o.full_name || (o.user_id === 'deleted' ? 'Deleted account' : 'Unknown patient'), patientEmail: o.email || '', patientPhone: o.phone || '', allergies: o.allergies || '',
    rejectionReason: o.rejection_reason || '', note: o.patient_note || '', warnings: o.warnings || [], totalAmount: o.total_amount ?? 0,
    prescriptionId: o.prescription_id, prescriptionNumber: o.prescription_id ? orders.rxNo(o.prescription_id) : null, prescriptionStatus: ['submitted', 'under_review'].includes(o.rx_status) ? 'pending' : o.rx_status,
    items: items.filter((i) => i.order_id === o.id).map((i) => ({ id: i.id, medicineId: i.medicine_id, name: i.medicine_name, quantity: i.quantity, category: i.category || '', rx: i.rx, unitPrice: i.unit_price ?? 0 })),
  }));
}
router.get('/orders', async (req, res) => {
  const where = ['TRUE'], params = [];
  const search = h.text(req.query.search, 'Search', { max: 80 }), status = h.text(req.query.status, 'Status', { max: 40 });
  if (status) { params.push(status); where.push(`o.status = $${params.length}`); }
  if (search) {
    const number = /^(?:ord-?)?0*(\d{1,12})$/i.exec(search)?.[1];
    if (number) { params.push(Number(number)); where.push(`o.id = $${params.length}`); }
    else { params.push(h.like(search)); where.push(`(u.full_name ILIKE $${params.length} OR u.email ILIKE $${params.length} OR u.phone ILIKE $${params.length})`); }
  }
  const [list, counts] = await Promise.all([orderRows(where.join(' AND '), params), db.all('SELECT status, COUNT(*)::int n FROM orders GROUP BY status')]);
  res.json({ orders: list, counts: Object.fromEntries(counts.map((c) => [c.status, c.n])) });
});
router.get('/orders/:id', async (req, res) => {
  const [order] = await orderRows('o.id = $1', [h.id(req.params.id)]);
  if (!order) throw h.notFound('Order');
  res.json({ order, openQuestions: orders.OPEN.includes(order.status) ? await orders.openQuestions(db.query, { id: order.id, prescription_id: order.prescriptionId }) : [] });
});
const move = (name, run, ...guards) => router.patch(`/orders/:id/${name}`, ...guards, async (req, res) => {
  const id = h.id(req.params.id), detail = await run(id, req);
  await audit(req, `order ${name}`, orders.orderNo(id), detail || null);
  res.json({ message: `${orders.orderNo(id)} updated` });
});
move('prepare', (id) => orders.step.prepare(id));
move('ready', async (id, req) => {
  let time = null;
  if (req.body?.pickupTime) { time = new Date(h.text(req.body.pickupTime, 'Pickup time', { max: 40 })); if (Number.isNaN(time.getTime())) throw h.bad('The pickup time is not a valid time'); }
  await orders.step.ready(id, time);
}, pharmacist);
move('reject', async (id, req) => { const reason = h.text(req.body?.reason, 'Reason', { max: 500, required: true }); await orders.step.reject(id, reason, req.staff.id); return reason; }, pharmacist);
move('complete', async (id, req) => {
  const without = req.body?.withoutCode === true;
  if (without && req.staff.role === 'Assistant') throw new h.HttpError(403, 'Without the code, a pharmacist has to hand the order over');
  await orders.step.complete(id, req.body?.code, without);
  return without ? 'handed over without the pickup code' : null;
});

// ---- prescriptions
const prescriptionView = (p) => ({
  id: p.id, trackingId: orders.rxNo(p.id), patientId: p.user_id, patientName: p.patient_name || p.full_name || 'Unknown patient', accountName: p.full_name || '', patientEmail: p.email || p.patient_email || '', allergies: p.allergies || '',
  fileName: p.file_name, fileType: p.file_type, hasFile: Boolean(p.storage_key || p.storage_url), patientSays: p.medicines_text || '', status: ['submitted', 'under_review'].includes(p.status) ? 'pending' : p.status,
  reviewNotes: p.review_notes || '', reviewedAt: p.reviewed_at, reviewedBy: p.reviewer || '', doctorName: p.doctor_name || '', validUntil: p.valid_until, createdAt: p.created_at,
});
const PRESCRIPTIONS = `SELECT p.*, u.full_name, u.email, u.allergies, s.full_name AS reviewer FROM prescriptions p LEFT JOIN users u ON u.firebase_uid = p.user_id LEFT JOIN staff_users s ON s.id = p.reviewed_by`;
router.get('/prescriptions', async (req, res) => {
  const where = ['TRUE'], params = [];
  const search = h.text(req.query.search, 'Search', { max: 80 }), status = h.text(req.query.status, 'Status', { max: 30 });
  if (status === 'pending') where.push(`p.status IN ('submitted', 'under_review')`);
  else if (status) { params.push(status); where.push(`p.status = $${params.length}`); }
  if (search) {
    const number = /^(?:rx-?)?0*(\d{1,12})$/i.exec(search)?.[1];
    if (number) { params.push(Number(number)); where.push(`p.id = $${params.length}`); }
    else { params.push(h.like(search)); where.push(`(p.patient_name ILIKE $${params.length} OR u.full_name ILIKE $${params.length} OR u.email ILIKE $${params.length})`); }
  }
  const [rows, counts] = await Promise.all([
    db.all(`${PRESCRIPTIONS} WHERE ${where.join(' AND ')} ORDER BY (p.status IN ('submitted', 'under_review')) DESC, p.created_at DESC LIMIT 200`, params),
    db.all(`SELECT CASE WHEN status IN ('submitted', 'under_review') THEN 'pending' ELSE status END AS s, COUNT(*)::int n FROM prescriptions GROUP BY 1`)]);
  res.json({ prescriptions: rows.map(prescriptionView), counts: Object.fromEntries(counts.map((c) => [c.s, c.n])) });
});
async function onePrescription(req) {
  const row = await db.one(`${PRESCRIPTIONS} WHERE p.id = $1`, [h.id(req.params.id)]);
  if (!row) throw h.notFound('Prescription');
  return row;
}
router.get('/prescriptions/:id', async (req, res) => {
  const row = await onePrescription(req);
  const wanted = await db.all(`SELECT i.medicine_id AS "medicineId", i.medicine_name AS name, SUM(i.quantity)::int AS quantity FROM orders o JOIN order_items i ON i.order_id = o.id
    WHERE o.prescription_id = $1 AND i.rx AND i.medicine_id IS NOT NULL AND o.status = ANY($2) GROUP BY 1, 2`, [row.id, orders.OPEN]);
  res.json({ prescription: prescriptionView(row), items: await orders.coverage(db.query, row.id), wanted, defaultDays: config.prescriptionDays, medicines: await db.all('SELECT id, name, rx FROM medicines WHERE is_active ORDER BY rx DESC, name') });
});
router.get('/prescriptions/:id/file', async (req, res) => {
  const row = await onePrescription(req), file = await storage.read(row);
  await audit(req, 'prescription opened', orders.rxNo(row.id));
  sendFile(res, row, file);
});
router.post('/prescriptions/:id/read', pharmacist, h.limit(40, 60), async (req, res) => {
  const row = await onePrescription(req);
  if (!ai.on()) throw new h.HttpError(503, 'Automatic reading is not set up. Please read the prescription yourself.');
  const result = await ai.readPrescription(await storage.read(row));
  await audit(req, 'prescription read automatically', orders.rxNo(row.id), result.model);
  const catalogue = (await db.all('SELECT id, name, ingredient, drug_class FROM medicines WHERE is_active')).map(safety.describe);
  res.json({ ...result, medicines: result.medicines.map((m) => { const g = safety.guess(m.name); const hit = catalogue.find((c) => c.ingredient === g || c.name.toLowerCase() === m.name.toLowerCase()); return { ...m, medicineId: hit?.id ?? null, catalogueName: hit?.name ?? null }; }) });
});
router.patch('/prescriptions/:id/approve', pharmacist, async (req, res) => {
  const b = req.body || {}, id = h.id(req.params.id);
  if (!Array.isArray(b.items) || !b.items.length || b.items.length > 40) throw h.bad('Enter at least one medicine from the prescription');
  const items = b.items.map((i) => [h.id(i.medicineId, 'Medicine'), h.integer(i.quantity, 'Number of packs', { min: 1, max: 500 }), h.text(i.directions, 'Directions', { max: 200 })]);
  if (new Set(items.map((i) => i[0])).size !== items.length) throw h.bad('Each medicine can be entered only once');
  const validUntil = h.date(b.validUntil, 'Valid until', { required: true });
  if (validUntil < h.today()) throw h.bad('"Valid until" is in the past');
  const doctor = h.text(b.doctorName, 'Doctor', { max: 150 }), notes = h.text(b.notes, 'Note', { max: 500 });
  await db.tx(async (query) => {
    const { rows: [row] } = await query('SELECT * FROM prescriptions WHERE id = $1 FOR UPDATE', [id]);
    if (!row) throw h.notFound('Prescription');
    await query('DELETE FROM prescription_items WHERE prescription_id = $1', [id]);
    for (const [medicineId, quantity, directions] of items) {
      const { rowCount } = await query('INSERT INTO prescription_items (prescription_id, medicine_id, quantity_allowed, directions) SELECT $1::bigint, id, $3::int, $4 FROM medicines WHERE id = $2 RETURNING medicine_id', [id, medicineId, quantity, directions]);
      if (!rowCount) throw h.notFound('Medicine');
    }
    await query(`UPDATE prescriptions SET status = 'approved', review_notes = $2, doctor_name = $3, valid_until = $4, reviewed_by = $5, reviewed_at = NOW(), updated_at = NOW() WHERE id = $1`, [id, notes, doctor, validUntil, req.staff.id]);
    await orders.notify(query, row.user_id, 'prescription', 'Prescription approved', `${orders.rxNo(id)} was approved. You can add the medicines to your cart.`);
    await audit(req, 'prescription approved', orders.rxNo(id), `${items.length} medicine(s), valid until ${validUntil}`, query);
  });
  res.json({ message: `${orders.rxNo(id)} approved` });
});
router.patch('/prescriptions/:id/reject', pharmacist, async (req, res) => {
  const id = h.id(req.params.id), notes = h.text(req.body?.notes, 'Reason', { max: 500, required: true });
  await db.tx(async (query) => {
    const { rows: [row] } = await query(`UPDATE prescriptions SET status = 'rejected', review_notes = $2, reviewed_by = $3, reviewed_at = NOW(), updated_at = NOW() WHERE id = $1 RETURNING user_id`, [id, notes, req.staff.id]);
    if (!row) throw h.notFound('Prescription');
    await query('DELETE FROM prescription_items WHERE prescription_id = $1', [id]);
    await orders.notify(query, row.user_id, 'prescription', 'Prescription not accepted', `${orders.rxNo(id)}: ${notes}`);
    await audit(req, 'prescription rejected', orders.rxNo(id), notes, query);
  });
  res.json({ message: `${orders.rxNo(id)} rejected` });
});

// ---- patients
router.get('/patients', async (req, res) => {
  const search = h.text(req.query.search, 'Search', { max: 80, required: true });
  if (search.length < 3) throw h.bad('Type at least 3 letters');
  const rows = await db.all(`SELECT u.firebase_uid AS id, u.full_name AS "fullName", u.email, u.phone, (SELECT COUNT(*)::int FROM orders o WHERE o.user_id = u.firebase_uid) AS orders FROM users u
    WHERE u.full_name ILIKE $1 OR u.email ILIKE $1 OR u.phone ILIKE $1 ORDER BY u.full_name LIMIT 30`, [h.like(search)]);
  await audit(req, 'patient search', null, search);
  res.json({ patients: rows });
});
router.get('/patients/:uid', pharmacist, async (req, res) => {
  const u = await db.one('SELECT * FROM users WHERE firebase_uid = $1', [req.params.uid]);
  if (!u) throw h.notFound('Patient');
  await audit(req, 'patient record opened', u.email);
  res.json({ patient: { id: u.firebase_uid, fullName: u.full_name || '', email: u.email, phone: u.phone || '', bloodGroup: u.blood_group || '', allergies: u.allergies || '', since: u.created_at, builtInPassword: Boolean(u.password_hash) },
    orders: await orderRows('o.user_id = $1', [u.firebase_uid], 'o.created_at DESC', 30), prescriptions: (await db.all(`${PRESCRIPTIONS} WHERE p.user_id = $1 ORDER BY p.id DESC LIMIT 30`, [u.firebase_uid])).map(prescriptionView) });
});
router.post('/patients/:uid/reset-code', pharmacist, async (req, res) => {
  const u = await db.one('SELECT * FROM users WHERE firebase_uid = $1', [req.params.uid]);
  if (!u) throw h.notFound('Patient');
  if (!u.password_hash) throw h.bad('This patient signs in through Firebase and resets the password in the app');
  await audit(req, 'patient reset code created', u.email);
  res.json(await auth.createCode('patient_reset', u.email, { by: req.staff.id, hours: 1 }));
});

// ---- reports
const REPORTS = {
  sales: [['order', 'handed_over', 'medicine', 'packs', 'unit_price', 'amount'], `SELECT o.id AS "order", COALESCE(o.completed_at, o.updated_at) AS handed_over, i.medicine_name AS medicine, i.quantity AS packs, i.unit_price, i.quantity * i.unit_price AS amount
    FROM orders o JOIN order_items i ON i.order_id = o.id WHERE o.status = 'completed' AND COALESCE(o.completed_at, o.updated_at)::date BETWEEN $1 AND $2 ORDER BY 2, 1`, true],
  reorder: [['medicine', 'on_shelf', 'reorder_level', 'used_last_30_days', 'suggested_order'], `SELECT m.name AS medicine, s.stock AS on_shelf, m.reorder_level, COALESCE(x.used, 0) AS used_last_30_days, GREATEST(m.reorder_level * 2, COALESCE(x.used, 0) * 2) - s.stock AS suggested_order
    FROM medicines m JOIN medicine_stock s ON s.medicine_id = m.id LEFT JOIN (SELECT medicine_id, SUM(-change)::int used FROM stock_movements WHERE order_id IS NOT NULL AND created_at > NOW() - INTERVAL '30 days' GROUP BY 1) x ON x.medicine_id = m.id
    WHERE m.is_active AND s.stock <= m.reorder_level ORDER BY s.stock, m.name`],
  expiry: [['medicine', 'batch', 'expiry_date', 'packs', 'days_left'], `SELECT m.name AS medicine, b.batch_no AS batch, b.expiry_date, b.quantity AS packs, b.expiry_date - CURRENT_DATE AS days_left FROM medicine_batches b JOIN medicines m ON m.id = b.medicine_id
    WHERE b.quantity > 0 AND b.expiry_date <= CURRENT_DATE + INTERVAL '180 days' ORDER BY b.expiry_date, m.name`],
  inventory: [['name', 'category', 'price', 'stock', 'rx', 'ingredient', 'group', 'pack_size', 'days_per_pack', 'max_per_order', 'reorder_level', 'expiry_date', 'description'], `SELECT m.name, m.category, m.price, s.stock, CASE WHEN m.rx THEN 'yes' ELSE 'no' END AS rx, m.ingredient, m.drug_class AS "group", m.pack_size, m.dose_interval_days AS days_per_pack, m.max_per_order, m.reorder_level, s.next_expiry AS expiry_date, m.description
    FROM medicines m JOIN medicine_stock s ON s.medicine_id = m.id WHERE m.is_active ORDER BY m.name`],
};
router.get('/reports/:name', async (req, res) => {
  const report = Object.hasOwn(REPORTS, req.params.name) && REPORTS[req.params.name];
  if (!report) throw h.notFound('Report');
  const [columns, sql, dated] = report;
  const params = dated ? [h.date(req.query.from, 'From', { required: true }), h.date(req.query.to, 'To', { required: true })] : [];
  const rows = await db.all(sql, params);
  if (req.query.format === 'csv') { await audit(req, 'report downloaded', req.params.name, params.join(' – ') || null); return res.type('text/csv').set('Content-Disposition', `attachment; filename="medivault-${req.params.name}.csv"`).send(h.csv(rows, columns)); }
  res.json({ columns, rows });
});

// ---- team and journal, for administrators
router.get('/team', adminOnly, async (_req, res) => res.json({
  staff: (await db.all('SELECT * FROM staff_users ORDER BY is_active DESC, full_name')).map(staffView), roles: auth.ROLES,
  invitations: await db.all(`SELECT email, role, expires_at AS "expiresAt" FROM one_time_codes WHERE kind = 'staff_invite' AND expires_at > NOW() ORDER BY created_at DESC`),
}));
router.post('/team/invite', adminOnly, async (req, res) => {
  const email = h.email(req.body?.email), role = h.oneOf(req.body?.role, 'Role', auth.ROLES);
  if (await db.one('SELECT 1 FROM staff_users WHERE LOWER(email) = $1', [email])) throw new h.HttpError(409, 'There is already an account with this email address');
  await audit(req, 'colleague invited', email, role);
  res.status(201).json(await auth.createCode('staff_invite', email, { role, by: req.staff.id }));
});
router.delete('/team/invite/:email', adminOnly, async (req, res) => { await db.query(`DELETE FROM one_time_codes WHERE kind = 'staff_invite' AND email = $1`, [req.params.email.toLowerCase()]); res.json({ message: 'Invitation withdrawn' }); });
router.patch('/team/:id', adminOnly, async (req, res) => {
  const id = h.id(req.params.id), b = req.body || {};
  if (id === req.staff.id) throw h.bad('You cannot change your own role or switch yourself off');
  const old = await db.one('SELECT * FROM staff_users WHERE id = $1', [id]);
  if (!old) throw h.notFound('Account');
  const role = b.role === undefined ? old.role : h.oneOf(b.role, 'Role', auth.ROLES), active = b.isActive === undefined ? old.is_active : h.bool(b.isActive, 'Active');
  await db.query('UPDATE staff_users SET role = $1, is_active = $2, updated_at = NOW() WHERE id = $3', [role, active, id]);
  if (!active) await db.query('DELETE FROM staff_sessions WHERE staff_id = $1', [id]);
  await audit(req, 'account changed', old.email, `${role}, ${active ? 'active' : 'switched off'}`);
  res.json({ message: `${old.full_name} saved` });
});
router.post('/team/:id/reset-code', adminOnly, async (req, res) => {
  const row = await db.one('SELECT * FROM staff_users WHERE id = $1', [h.id(req.params.id)]);
  if (!row) throw h.notFound('Account');
  await audit(req, 'reset code created', row.email);
  res.json(await auth.createCode('staff_reset', row.email.toLowerCase(), { by: req.staff.id, hours: 2 }));
});
router.get('/audit', adminOnly, async (req, res) => {
  const search = h.text(req.query.search, 'Search', { max: 80 }), before = req.query.before ? h.id(req.query.before) : null;
  const rows = await db.all(`SELECT id, staff_name AS staff, action, target, detail, created_at AS "createdAt" FROM audit_log
    WHERE ($1::text IS NULL OR staff_name ILIKE $1 OR action ILIKE $1 OR target ILIKE $1 OR detail ILIKE $1) AND ($2::bigint IS NULL OR id < $2) ORDER BY id DESC LIMIT 100`, [search && h.like(search), before]);
  res.json({ entries: rows });
});

// ---- own settings
router.patch('/settings/profile', async (req, res) => {
  const b = req.body || {};
  const row = await db.one('UPDATE staff_users SET full_name = $1, phone = $2, department = $3, updated_at = NOW() WHERE id = $4 RETURNING *',
    [h.text(b.fullName, 'Full name', { max: 150, required: true }), h.text(b.phone, 'Phone number', { max: 30 }), h.text(b.department, 'Department', { max: 120 }) || DEPARTMENT, req.staff.id]);
  res.json({ message: 'Profile saved', staff: staffView(row) });
});
router.patch('/settings/preferences', async (req, res) => {
  const b = req.body || {}, s = req.staff;
  const flag = (key, column) => (b[key] === undefined ? s[column] : h.bool(b[key], key));
  const row = await db.one('UPDATE staff_users SET order_alerts = $1, low_stock_alerts = $2, expiry_alerts = $3, theme = $4, sidebar_density = $5, updated_at = NOW() WHERE id = $6 RETURNING *', [
    flag('orderAlerts', 'order_alerts'), flag('lowStockAlerts', 'low_stock_alerts'), flag('expiryAlerts', 'expiry_alerts'),
    b.theme === undefined ? s.theme : h.oneOf(b.theme, 'Theme', ['light', 'dark', 'system']), b.sidebarDensity === undefined ? s.sidebar_density : h.oneOf(b.sidebarDensity, 'Density', ['compact', 'default', 'relaxed']), s.id]);
  res.json({ message: 'Saved', staff: staffView(row) });
});
router.patch('/settings/password', ...signInLimit, async (req, res) => {
  if (!await auth.verifyPassword(req.body?.currentPassword, req.staff.password_hash, req.staff.password_salt)) throw h.bad('Your current password is not right');
  const next = await auth.hashPassword(auth.checkNewPassword(req.body?.newPassword, req.staff.email));
  await db.query('UPDATE staff_users SET password_hash = $1, password_salt = $2, updated_at = NOW() WHERE id = $3', [next.hash, next.salt, req.staff.id]);
  await db.query('DELETE FROM staff_sessions WHERE staff_id = $1 AND id <> $2', [req.staff.id, req.staff.session_id]);
  res.json({ message: 'Password changed. Other devices were signed out.' });
});
module.exports = router;
