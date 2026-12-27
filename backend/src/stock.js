const { HttpError, bad } = require('./http');

/** Takes packs from the batches that expire first. Runs inside a transaction. */
async function take(query, item, orderId) {
  const { rows } = await query(`SELECT id, batch_no, quantity FROM medicine_batches
    WHERE medicine_id = $1 AND quantity > 0 AND (expiry_date IS NULL OR expiry_date > CURRENT_DATE)
    ORDER BY expiry_date NULLS LAST, id FOR UPDATE`, [item.medicine_id]);
  const available = rows.reduce((sum, b) => sum + b.quantity, 0);
  if (available < item.quantity) throw new HttpError(409, available ? `Only ${available} of ${item.medicine_name} left` : `${item.medicine_name} is out of stock`, { code: 'stock' });
  let need = item.quantity;
  for (const batch of rows) {
    if (!need) break;
    const n = Math.min(need, batch.quantity);
    need -= n;
    await query('UPDATE medicine_batches SET quantity = quantity - $1 WHERE id = $2', [n, batch.id]);
    await query('INSERT INTO order_allocations (order_item_id, batch_id, quantity) VALUES ($1, $2, $3)', [item.id, batch.id, n]);
    await query(`INSERT INTO stock_movements (medicine_id, batch_no, change, reason, order_id) VALUES ($1, $2, $3, 'order', $4)`, [item.medicine_id, batch.batch_no, -n, orderId]);
  }
}

/** Puts the packs of an order back into the batches they came from. */
async function giveBack(query, orderId, reason, staffId = null) {
  const { rows } = await query(`SELECT a.order_item_id, a.batch_id, a.quantity, b.batch_no, b.medicine_id FROM order_allocations a
    JOIN order_items i ON i.id = a.order_item_id JOIN medicine_batches b ON b.id = a.batch_id WHERE i.order_id = $1`, [orderId]);
  for (const a of rows) {
    await query('UPDATE medicine_batches SET quantity = quantity + $1 WHERE id = $2', [a.quantity, a.batch_id]);
    await query('DELETE FROM order_allocations WHERE order_item_id = $1 AND batch_id = $2', [a.order_item_id, a.batch_id]);
    await query('INSERT INTO stock_movements (medicine_id, batch_no, change, reason, order_id, staff_id) VALUES ($1, $2, $3, $4, $5, $6)', [a.medicine_id, a.batch_no, a.quantity, reason, orderId, staffId]);
  }
  for (const medicineId of new Set(rows.map((r) => r.medicine_id))) await tellWatchers(query, medicineId);
}

const REASONS = ['delivery', 'correction', 'damaged', 'expired', 'returned'];
/** A counted change by staff: a delivery, a correction, or packs thrown away. */
async function change(query, { medicineId, batchNo, expiry, amount, reason, staffId, note }) {
  if (!REASONS.includes(reason)) throw bad(`Reason must be one of: ${REASONS.join(', ')}`);
  if (['damaged', 'expired'].includes(reason) && amount > 0) throw bad('Packs that are thrown away must be a minus number');
  if (reason === 'delivery' && amount < 0) throw bad('A delivery must be a plus number');
  const { rows: [batch] } = await query('SELECT * FROM medicine_batches WHERE medicine_id = $1 AND batch_no = $2 FOR UPDATE', [medicineId, batchNo]);
  if (!batch && amount < 0) throw bad(`There is no batch ${batchNo}`);
  if (batch && expiry && batch.expiry_date && batch.expiry_date !== expiry) throw bad(`Batch ${batchNo} is already registered with the expiry date ${batch.expiry_date}`);
  if (!batch && !expiry) throw bad('A new batch needs an expiry date');
  if (batch && batch.quantity + amount < 0) throw bad(`Batch ${batchNo} holds only ${batch.quantity}`);
  if (batch) await query('UPDATE medicine_batches SET quantity = quantity + $1, expiry_date = COALESCE(expiry_date, $2) WHERE id = $3', [amount, expiry, batch.id]);
  else await query('INSERT INTO medicine_batches (medicine_id, batch_no, expiry_date, quantity) VALUES ($1, $2, $3, $4)', [medicineId, batchNo, expiry, amount]);
  await query('INSERT INTO stock_movements (medicine_id, batch_no, change, reason, staff_id, note) VALUES ($1, $2, $3, $4, $5, $6)', [medicineId, batchNo, amount, reason, staffId, note]);
  if (amount > 0) await tellWatchers(query, medicineId);
}

/** Tells the patients who asked for it that a medicine is available again, once. */
async function tellWatchers(query, medicineId) {
  const { rows: [m] } = await query('SELECT m.name, s.stock FROM medicines m JOIN medicine_stock s ON s.medicine_id = m.id WHERE m.id = $1 AND m.is_active', [medicineId]);
  if (!m || m.stock < 1) return;
  await query(`INSERT INTO notifications (user_id, type, title, message)
    SELECT w.user_id, 'stock', 'Back in stock', $2 FROM stock_watches w LEFT JOIN user_settings s ON s.user_id = w.user_id
    WHERE w.medicine_id = $1 AND COALESCE(s.low_stock_alerts, TRUE)`, [medicineId, `${m.name} is available again.`]);
  await query('DELETE FROM stock_watches WHERE medicine_id = $1', [medicineId]);
}
module.exports = { take, giveBack, change, REASONS };
