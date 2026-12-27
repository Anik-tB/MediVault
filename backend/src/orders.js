// The life of an order. Every step locks the order, so two people cannot take
// different decisions about it at the same moment.
//   pending_pickup -> preparing -> ready_for_pickup -> completed
//   and out of the first three: rejected, cancelled (by the patient), expired
const crypto = require('node:crypto');
const config = require('./config');
const db = require('./db');
const safety = require('./safety');
const stock = require('./stock');
const { HttpError, bad, notFound } = require('./http');

const OPEN = ['pending_pickup', 'preparing', 'ready_for_pickup'];
const GONE = ['rejected', 'cancelled', 'expired'];
const LABELS = { pending_pickup: 'Waiting', preparing: 'Preparing', ready_for_pickup: 'Ready for pickup', completed: 'Picked up', rejected: 'Rejected', cancelled: 'Cancelled', expired: 'Not picked up' };
const orderNo = (id) => `ORD-${String(id).padStart(4, '0')}`;
const rxNo = (id) => `RX-${String(id).padStart(4, '0')}`;

async function notify(query, uid, type, title, message) {
  const setting = type === 'order' || type === 'prescription' ? 'order_alerts' : 'expiry_alerts';
  await query(`INSERT INTO notifications (user_id, type, title, message)
    SELECT $1::varchar, $2, $3, $4 WHERE EXISTS (SELECT 1 FROM users WHERE firebase_uid = $1)
      AND COALESCE((SELECT ${setting} FROM user_settings WHERE user_id = $1), TRUE)`, [uid, type, title, message]);
}

const RULES = `SELECT r.severity, r.clinical_description, a.name a_name, a.ingredient a_ingredient, b.name b_name, b.ingredient b_ingredient
  FROM drug_interactions r JOIN medicines a ON a.id = r.medicine_a_id JOIN medicines b ON b.id = r.medicine_b_id`;
/** What the patient probably still takes: orders of the last 30 days, or longer if a pack lasts longer. */
const CURRENT = `SELECT DISTINCT ON (m.id) m.id, m.name, m.ingredient, m.drug_class, o.created_at,
    GREATEST(0, m.dose_interval_days - (CURRENT_DATE - o.created_at::date))::int AS days_left
  FROM orders o JOIN order_items i ON i.order_id = o.id JOIN medicines m ON m.id = i.medicine_id
  WHERE o.user_id = $1 AND NOT (o.status = ANY($2)) AND o.created_at > NOW() - GREATEST(30, m.dose_interval_days) * INTERVAL '1 day'
  ORDER BY m.id, o.created_at DESC`;

async function safetyCheck(query, user, medicines) {
  const [rules, current] = [(await query(RULES)).rows, (await query(CURRENT, [user.firebase_uid, GONE])).rows];
  return safety.check({ cart: medicines, current, rules, allergies: user.allergies });
}

const CART = `SELECT c.id AS cart_item_id, c.quantity, m.id, m.id AS medicine_id, m.name, m.name AS medicine_name, m.ingredient, m.drug_class, m.rx, m.category,
    m.price, m.pack_size, m.max_per_order, m.is_active, s.stock
  FROM cart_items c JOIN medicines m ON m.id = c.medicine_id JOIN medicine_stock s ON s.medicine_id = m.id
  WHERE c.user_id = $1 ORDER BY c.created_at, c.id`;

function totals(items) {
  const cents = items.reduce((sum, i) => sum + Math.round(i.price * 100) * i.quantity, 0);
  const vat = Math.round(cents * config.vatPercent / 100);
  return { subtotal: cents / 100, vat: vat / 100, vatPercent: config.vatPercent, total: (cents + vat) / 100 };
}

/** What a prescription still covers, after the orders that already use it. */
const COVER = `SELECT p.medicine_id, m.name, p.quantity_allowed, p.directions, COALESCE(SUM(i.quantity) FILTER (WHERE o.id IS NOT NULL), 0)::int AS used
  FROM prescription_items p JOIN medicines m ON m.id = p.medicine_id
  LEFT JOIN order_items i ON i.medicine_id = p.medicine_id
  LEFT JOIN orders o ON o.id = i.order_id AND o.prescription_id = p.prescription_id AND NOT (o.status = ANY($2)) AND o.id <> $3
  WHERE p.prescription_id = $1 GROUP BY p.medicine_id, m.name, p.quantity_allowed, p.directions ORDER BY m.name`;
async function coverage(query, prescriptionId, exceptOrder = 0) {
  return (await query(COVER, [prescriptionId, GONE, exceptOrder])).rows.map((r) => ({ medicineId: r.medicine_id, name: r.name, allowed: r.quantity_allowed, used: r.used, left: Math.max(0, r.quantity_allowed - r.used), directions: r.directions || '' }));
}
async function missingFromPrescription(query, prescription, rxItems, exceptOrder) {
  const cover = new Map((await coverage(query, prescription.id, exceptOrder)).map((c) => [c.medicineId, c]));
  return rxItems.flatMap((item) => {
    const left = cover.get(item.medicine_id)?.left ?? 0;
    return left >= item.quantity ? [] : [`${item.medicine_name}: ${cover.has(item.medicine_id) ? `${left} left on ${rxNo(prescription.id)}` : `not on ${rxNo(prescription.id)}`}`];
  });
}

async function place(user, { prescriptionId = null, acknowledged = false, note = null }) {
  return db.tx(async (query) => {
    await query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [user.id]);
    const uid = user.firebase_uid;
    const { rows: items } = await query(CART, [uid]);
    if (!items.length) throw bad('Your cart is empty');
    const { rows: [{ n }] } = await query('SELECT COUNT(*)::int n FROM orders WHERE user_id = $1 AND status = ANY($2)', [uid, OPEN]);
    if (n >= 5) throw new HttpError(409, 'You already have 5 open orders. Pick one up or cancel it first.');
    for (const item of items) {
      if (!item.is_active) throw new HttpError(409, `${item.name} is no longer offered. Please remove it from the cart.`);
      if (item.quantity < 1 || item.quantity > item.max_per_order) throw bad(`You can order up to ${item.max_per_order} of ${item.name} at once`);
    }

    const findings = await safetyCheck(query, user, items);
    const severe = findings.filter((f) => f.severity === 'severe');
    if (severe.length) throw new HttpError(409, severe[0].message, { code: 'blocked', findings });
    if (findings.length && !acknowledged) throw new HttpError(409, 'Please read the safety notes first', { code: 'acknowledge', findings });

    const rxItems = items.filter((i) => i.rx);
    let prescription = null;
    if (rxItems.length) {
      ({ rows: [prescription] } = await query(`SELECT * FROM prescriptions WHERE user_id = $1 AND status IN ('submitted', 'under_review', 'approved')
        AND (valid_until IS NULL OR valid_until >= CURRENT_DATE) AND ($2::bigint IS NULL OR id = $2)
        ORDER BY (status = 'approved') DESC, created_at DESC LIMIT 1 FOR UPDATE`, [uid, prescriptionId]));
      if (!prescription) throw new HttpError(403, `Please upload a prescription for: ${rxItems.map((i) => i.name).join(', ')}`, { code: 'prescription' });
      if (prescription.status === 'approved') {
        const missing = await missingFromPrescription(query, prescription, rxItems, 0);
        if (missing.length) throw new HttpError(409, `Your prescription does not cover this order. ${missing.join('; ')}.`, { code: 'prescription' });
      }
    }

    const { total } = totals(items);
    const { rows: [order] } = await query(`INSERT INTO orders (user_id, status, prescription_id, total_amount, warnings, patient_note, pickup_code)
      VALUES ($1, 'pending_pickup', $2, $3, $4, $5, $6) RETURNING *`,
    [uid, prescription?.id ?? null, total, JSON.stringify(findings), note, String(crypto.randomInt(1_000_000)).padStart(6, '0')]);
    for (const item of [...items].sort((a, b) => a.medicine_id - b.medicine_id)) { // same lock order for everybody
      const { rows: [row] } = await query('INSERT INTO order_items (order_id, medicine_id, medicine_name, quantity, unit_price, rx) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *',
        [order.id, item.medicine_id, item.name, item.quantity, item.price, Boolean(item.rx)]);
      await stock.take(query, row, order.id);
    }
    await query('DELETE FROM cart_items WHERE user_id = $1', [uid]);
    await notify(query, uid, 'order', 'Order received', `${orderNo(order.id)} was sent to the pharmacy. We tell you when it is ready.`);
    return order;
  });
}

async function lock(query, orderId) {
  const { rows: [order] } = await query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId]);
  if (!order) throw notFound('Order');
  return order;
}
function must(order, ...allowed) {
  if (!allowed.includes(order.status)) throw new HttpError(409, `${orderNo(order.id)} is already "${LABELS[order.status] || order.status}"`);
}

/** Everything that stands between an order and the counter. An empty list means it may be handed out. */
async function openQuestions(query, order) {
  const { rows: rxItems } = await query('SELECT medicine_id, medicine_name, quantity FROM order_items WHERE order_id = $1 AND rx', [order.id]);
  if (!rxItems.length) return [];
  if (!order.prescription_id) return ['This order has prescription medicines but no prescription'];
  const { rows: [prescription] } = await query('SELECT *, valid_until < CURRENT_DATE AS outdated FROM prescriptions WHERE id = $1', [order.prescription_id]);
  if (!prescription || prescription.status !== 'approved') return [`${rxNo(order.prescription_id)} has not been approved yet`];
  if (prescription.outdated) return [`${rxNo(prescription.id)} is no longer valid`];
  return missingFromPrescription(query, prescription, rxItems, order.id);
}

const step = {
  prepare: (orderId) => db.tx(async (query) => {
    const order = await lock(query, orderId);
    must(order, 'pending_pickup');
    await query(`UPDATE orders SET status = 'preparing', updated_at = NOW() WHERE id = $1`, [orderId]);
    await notify(query, order.user_id, 'order', 'Order is being prepared', `The pharmacy is preparing ${orderNo(orderId)}.`);
  }),
  ready: (orderId, pickupTime) => db.tx(async (query) => {
    const order = await lock(query, orderId);
    must(order, 'pending_pickup', 'preparing');
    const problems = await openQuestions(query, order);
    if (problems.length) throw new HttpError(409, problems.join('; '), { code: 'prescription', problems });
    const from = pickupTime && pickupTime > new Date() ? pickupTime : new Date();
    const until = new Date(from.getTime() + config.holdDays * 86_400_000);
    await query(`UPDATE orders SET status = 'ready_for_pickup', pickup_time = $2, hold_until = $3, pickup_code = COALESCE(pickup_code, $4), rejection_reason = NULL, updated_at = NOW() WHERE id = $1`,
      [orderId, from, until, String(crypto.randomInt(1_000_000)).padStart(6, '0')]);
    await notify(query, order.user_id, 'order', 'Ready for pickup', `${orderNo(orderId)} is ready. Bring your pickup code; it is shown with the order. We keep it for ${config.holdDays} days.`);
  }),
  reject: (orderId, reason, staffId) => db.tx(async (query) => {
    const order = await lock(query, orderId);
    must(order, ...OPEN);
    await query(`UPDATE orders SET status = 'rejected', rejection_reason = $2, updated_at = NOW() WHERE id = $1`, [orderId, reason]);
    await stock.giveBack(query, orderId, 'order rejected', staffId);
    await notify(query, order.user_id, 'order', 'Order rejected', `${orderNo(orderId)} could not be prepared: ${reason}`);
  }),
  complete: (orderId, code, withoutCode) => db.tx(async (query) => {
    const order = await lock(query, orderId);
    must(order, 'ready_for_pickup');
    if (!withoutCode && order.pickup_code && String(code || '').trim() !== order.pickup_code) throw bad('The pickup code is not right');
    const problems = await openQuestions(query, order);
    if (problems.length) throw new HttpError(409, problems.join('; '), { code: 'prescription', problems });
    await query(`UPDATE orders SET status = 'completed', completed_at = NOW(), updated_at = NOW() WHERE id = $1`, [orderId]);
    await notify(query, order.user_id, 'order', 'Picked up', `${orderNo(orderId)} was handed over. Take care!`);
  }),
  cancel: (orderId, uid) => db.tx(async (query) => {
    const order = await lock(query, orderId);
    if (order.user_id !== uid) throw notFound('Order');
    must(order, 'pending_pickup', 'preparing');
    await query(`UPDATE orders SET status = 'cancelled', updated_at = NOW() WHERE id = $1`, [orderId]);
    await stock.giveBack(query, orderId, 'order cancelled');
  }),
};

/** Runs every few minutes: orders nobody collected, reminders, old sessions. */
async function housekeeping() {
  const late = await db.all(`SELECT id FROM orders WHERE status = 'ready_for_pickup' AND hold_until < NOW()`);
  for (const { id } of late) {
    await db.tx(async (query) => {
      const order = await lock(query, id);
      if (order.status !== 'ready_for_pickup' || order.hold_until > new Date()) return;
      await query(`UPDATE orders SET status = 'expired', updated_at = NOW() WHERE id = $1`, [id]);
      await stock.giveBack(query, id, 'order not picked up');
      await notify(query, order.user_id, 'order', 'Order not picked up', `${orderNo(id)} was not collected in time and went back to the shelf. You can order again.`);
    });
  }
  // A medicine that is taken all the time runs out: say so two days before.
  const due = await db.all(`SELECT DISTINCT ON (o.user_id, m.id) o.id AS order_id, o.user_id, m.name, m.dose_interval_days AS days, o.completed_at FROM orders o
    JOIN order_items i ON i.order_id = o.id JOIN medicines m ON m.id = i.medicine_id
    WHERE o.status = 'completed' AND m.is_active AND m.dose_interval_days > 2 ORDER BY o.user_id, m.id, o.completed_at DESC`);
  for (const d of due) {
    const age = (Date.now() - new Date(d.completed_at).getTime()) / 86_400_000;
    if (age < d.days - 2 || age > d.days + 5) continue;
    const message = `Your ${d.name} from ${orderNo(d.order_id)} should run out soon. Ask your doctor if you need to go on with it, and order in time.`;
    const known = await db.one(`SELECT 1 FROM notifications WHERE user_id = $1 AND type = 'refill' AND message = $2`, [d.user_id, message]);
    if (!known) await notify(db.query, d.user_id, 'refill', 'Medicine is running out', message);
  }
  await db.query('DELETE FROM patient_sessions WHERE expires_at < NOW()');
  await db.query('DELETE FROM staff_sessions WHERE expires_at < NOW()');
  await db.query('DELETE FROM one_time_codes WHERE expires_at < NOW()');
  return late.length;
}
module.exports = { OPEN, GONE, LABELS, CART, orderNo, rxNo, notify, safetyCheck, totals, coverage, place, step, openQuestions, housekeeping };
