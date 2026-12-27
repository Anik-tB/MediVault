const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { start } = require('./helper');
const http = require('../src/http');
const orders = require('../src/orders');

let s, admin, pharmacist, assistant, patient;
test.before(async () => { s = await start(); [admin, pharmacist, assistant] = [await s.staff('admin'), await s.staff('pharmacist'), await s.staff('assistant')]; patient = await s.patient(); });
test.after(() => s.stop());
test.beforeEach(() => http.resetLimits());

const id = (name) => s.ids[name];
const stockOf = async (name) => (await s.db.one('SELECT stock FROM medicine_stock WHERE medicine_id = $1', [id(name)])).stock;
const fill = async (who, ...items) => { await who.delete('/cart'); for (const [name, quantity = 1] of items) { const r = await who.post('/cart', { medicineId: id(name), quantity }); assert.equal(r.status, 200, JSON.stringify(r.body)); } };
const approve = (rx, items, more = {}) => pharmacist.patch(`/admin/prescriptions/${rx}/approve`, { validUntil: '2099-01-01', items: items.map(([name, quantity]) => ({ medicineId: id(name), quantity })), ...more });

test('nobody becomes staff without an invitation', async () => {
  const body = { fullName: 'Mallory', email: 'mallory@example.com', employeeId: 'X', department: 'Pharmacy', password: 'a-long-password' };
  assert.equal((await s.call('POST', '/admin/auth/register', { body })).status, 401); // the old open sign-up is gone
  assert.equal((await s.call('POST', '/admin/auth/join', { body: { ...body, code: 'AAAA-BBBB-CCCC' } })).status, 400);
  for (const who of [pharmacist, assistant]) assert.equal((await who.post('/admin/team/invite', { email: body.email, role: 'Pharmacist' })).status, 403);
  const { body: invite } = await admin.post('/admin/team/invite', { email: body.email, role: 'Assistant' });
  assert.equal((await s.call('POST', '/admin/auth/join', { body: { ...body, email: 'other@example.com', code: invite.code } })).status, 400);
  const joined = await s.call('POST', '/admin/auth/join', { body: { ...body, role: 'System Administrator', code: invite.code.toLowerCase() } });
  assert.equal(joined.status, 201);
  assert.equal(joined.body.staff.role, 'Assistant');
  assert.equal((await s.call('POST', '/admin/auth/join', { body: { ...body, email: 'mallory@example.com', code: invite.code } })).status, 400);
  await admin.patch(`/admin/team/${joined.body.staff.id}`, { isActive: false });
  assert.equal((await s.as(joined.body.token).get('/admin/orders')).status, 401);
});
test('patients and visitors cannot use staff addresses, and staff tokens are no patient tokens', async () => {
  for (const url of ['/admin/orders', '/admin/patients?search=demo', '/admin/prescriptions', '/admin/team', '/admin/reports/sales']) {
    assert.equal((await s.call('GET', url)).status, 401, url);
    assert.equal((await patient.get(url)).status, 401, url);
  }
  assert.equal((await admin.get('/orders')).status, 401);
  assert.equal((await assistant.get('/admin/audit')).status, 403);
  assert.equal((await assistant.patch(`/admin/medicines/${id('Aspirin 300mg')}`, { price: 0 })).status, 403);
});
test('sign-in attempts are limited per account', async () => {
  let last;
  for (let i = 0; i < 9; i++) last = await s.call('POST', '/auth/login', { body: { email: 'patient@medivault.test', password: 'wrong-password' } });
  assert.equal(last.status, 429);
});
test('passwords: reset by a one-time code, other devices are signed out', async () => {
  const who = await s.newPatient('reset@example.com');
  const uid = (await s.db.one(`SELECT firebase_uid u FROM users WHERE email = 'reset@example.com'`)).u;
  const { body } = await pharmacist.post(`/admin/patients/${uid}/reset-code`);
  assert.equal((await s.call('POST', '/auth/reset', { body: { email: 'patient@medivault.test', code: body.code, password: 'brand-new-password' } })).status, 400);
  assert.equal((await s.call('POST', '/auth/reset', { body: { email: 'reset@example.com', code: body.code, password: 'short' } })).status, 400);
  assert.equal((await s.call('POST', '/auth/reset', { body: { email: 'reset@example.com', code: body.code, password: 'brand-new-password' } })).status, 200);
  assert.equal((await who.get('/profile')).status, 401);
  assert.equal((await s.call('POST', '/auth/login', { body: { email: 'reset@example.com', password: 'brand-new-password' } })).status, 200);
});
test('the name in the profile stays as the patient wrote it', async () => {
  await patient.patch('/profile', { fullName: 'Rahima Demo' });
  await patient.get('/dashboard');
  assert.equal((await patient.get('/profile')).body.profile.fullName, 'Rahima Demo');
  assert.equal((await patient.patch('/profile', { bloodGroup: 'Z' })).status, 400);
});

test('catalogue search treats % as a letter and never shows hidden medicines', async () => {
  assert.equal((await s.call('GET', '/medicines?search=%25')).body.medicines.length, 0);
  assert.equal((await s.call('GET', '/medicines?search=metf')).body.medicines.length, 1);
  await pharmacist.patch(`/admin/medicines/${id('B-Complex')}`, { isActive: false });
  assert.equal((await s.call('GET', '/medicines?search=complex')).body.medicines.length, 0);
  assert.equal((await patient.post('/cart', { medicineId: id('B-Complex') })).status, 404);
  await pharmacist.patch(`/admin/medicines/${id('B-Complex')}`, { isActive: true });
});
test('quantities must make sense', async () => {
  for (const quantity of [-5, 0, 1.5, '1; DROP TABLE users', 1e9]) assert.equal((await patient.post('/cart', { medicineId: id('Aspirin 300mg'), quantity })).status, 400, String(quantity));
  await fill(patient, ['Vitamin C (Ceevit)', 100]);
  assert.equal((await patient.get('/cart')).body.items[0].quantity, 10);
});

test('an order takes packs from the shelf; cancelling and rejecting puts them back', async () => {
  const before = await stockOf('Cetirizine 10mg');
  await fill(patient, ['Cetirizine 10mg', 3]);
  const placed = await patient.post('/orders', {});
  assert.equal(placed.status, 201, JSON.stringify(placed.body));
  assert.equal(placed.body.order.total, 94.5); // 90 + 5 %
  assert.equal(await stockOf('Cetirizine 10mg'), before - 3);
  const stranger = await s.newPatient('stranger@example.com');
  assert.equal((await stranger.delete(`/orders/${placed.body.order.id}`)).status, 404);
  assert.equal((await stranger.post(`/orders/${placed.body.order.id}/again`)).status, 409);
  assert.equal((await patient.delete(`/orders/${placed.body.order.id}`)).status, 200);
  assert.equal((await patient.delete(`/orders/${placed.body.order.id}`)).status, 409);
  assert.equal(await stockOf('Cetirizine 10mg'), before);
  assert.equal((await patient.get('/orders')).body.orders.find((o) => o.id === placed.body.order.id).status, 'cancelled'); // the record stays

  await fill(patient, ['Cetirizine 10mg', 2]);
  const { order } = (await patient.post('/orders', {})).body;
  await assistant.patch(`/admin/orders/${order.id}/prepare`);
  assert.equal((await pharmacist.patch(`/admin/orders/${order.id}/reject`, {})).status, 400);
  assert.equal((await pharmacist.patch(`/admin/orders/${order.id}/reject`, { reason: 'Box damaged' })).status, 200); // was impossible while preparing
  assert.equal(await stockOf('Cetirizine 10mg'), before);
});
test('two people cannot buy the last pack', async () => {
  const people = await Promise.all(['a', 'b', 'c'].map((n) => s.newPatient(`last-${n}@example.com`)));
  const { id: medicine } = (await pharmacist.post('/admin/medicines', { name: 'Last Pack', category: 'Test', price: 10 })).body;
  s.ids['Last Pack'] = medicine;
  await assistant.post(`/admin/medicines/${medicine}/stock`, { reason: 'delivery', amount: 1, batchNo: 'L1', expiryDate: '2099-01-01' });
  for (const p of people) await fill(p, ['Last Pack', 1]);
  const results = await Promise.all(people.map((p) => p.post('/orders', {})));
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409]);
  assert.equal(await stockOf('Last Pack'), 0);
});
test('batches: first expiring first, expired packs are never sold', async () => {
  const { id: medicine } = (await pharmacist.post('/admin/medicines', { name: 'Batched', category: 'Test', price: 10 })).body;
  s.ids.Batched = medicine;
  const add = (batchNo, expiryDate, amount) => assistant.post(`/admin/medicines/${medicine}/stock`, { reason: 'delivery', amount, batchNo, expiryDate });
  await add('LATE', '2099-06-01', 5); await add('SOON', '2098-01-01', 2);
  await s.db.query(`INSERT INTO medicine_batches (medicine_id, batch_no, expiry_date, quantity) VALUES ($1, 'OLD', CURRENT_DATE, 50)`, [medicine]);
  assert.equal(await stockOf('Batched'), 7);
  await fill(patient, ['Batched', 3]);
  assert.equal((await patient.post('/orders', {})).status, 201);
  const left = Object.fromEntries((await s.db.all('SELECT batch_no, quantity FROM medicine_batches WHERE medicine_id = $1', [medicine])).map((b) => [b.batch_no, b.quantity]));
  assert.deepEqual(left, { LATE: 4, SOON: 0, OLD: 50 });
  assert.equal((await assistant.post(`/admin/medicines/${medicine}/stock`, { reason: 'expired', amount: -50, batchNo: 'OLD' })).status, 403);
  assert.equal((await pharmacist.post(`/admin/medicines/${medicine}/stock`, { reason: 'expired', amount: -51, batchNo: 'OLD' })).status, 400);
  assert.equal((await pharmacist.post(`/admin/medicines/${medicine}/stock`, { reason: 'expired', amount: -50, batchNo: 'OLD' })).status, 200);
  assert.equal((await add('LATE', '2050-01-01', 5)).status, 400);
});

test('safety notes: severe ones stop the order, the others must be read', async () => {
  await fill(patient, ['Amoxicillin 500mg']); // the demo patient is allergic to penicillin
  let r = await patient.post('/orders', { acknowledged: true });
  assert.equal(r.status, 409); assert.equal(r.body.code, 'blocked');
  await fill(patient, ['Ibuprofen 400mg'], ['Aspirin 300mg']);
  r = await patient.post('/orders', {});
  assert.equal(r.body.code, 'acknowledge'); assert.equal(r.body.findings[0].kind, 'interaction');
  r = await patient.post('/orders', { acknowledged: true });
  assert.equal(r.status, 201);
  assert.equal((await pharmacist.get(`/admin/orders/${r.body.order.id}`)).body.order.warnings.length, 1); // the pharmacist sees it too
});

test('prescription medicines wait for a pharmacist and only as many as written', async () => {
  const who = await s.newPatient('rx@example.com');
  await fill(who, ['Atorvastatin 10mg', 2]);
  assert.equal((await who.post('/orders', {})).status, 403);
  const rx = (await s.upload(who)).body.prescription;
  assert.equal(rx.status, 'pending');
  const { order } = (await who.post('/orders', {})).body;
  let r = await pharmacist.patch(`/admin/orders/${order.id}/ready`, {});
  assert.equal(r.status, 409); assert.match(r.body.error, /not been approved/);
  assert.equal((await assistant.patch(`/admin/prescriptions/${rx.id}/approve`, { items: [] })).status, 403);
  assert.equal((await approve(rx.id, [])).status, 400);
  await approve(rx.id, [['Atorvastatin 10mg', 1]]);
  r = await pharmacist.patch(`/admin/orders/${order.id}/ready`, {});
  assert.match(r.body.error, /1 left/);
  assert.equal((await approve(rx.id, [['Atorvastatin 10mg', 3]], { doctorName: 'Dr. A', notes: 'ok' })).status, 200);
  assert.equal((await pharmacist.patch(`/admin/orders/${order.id}/ready`, {})).status, 200);
  assert.deepEqual((await who.get('/prescriptions')).body.prescriptions[0].items.map((i) => [i.allowed, i.used, i.left]), [[3, 2, 1]]);

  const code = (await who.get('/orders')).body.orders[0].pickupCode;
  assert.match(code, /^\d{6}$/);
  assert.equal(JSON.stringify((await pharmacist.get('/admin/orders')).body).includes(code), false); // staff must ask for it
  assert.equal((await assistant.patch(`/admin/orders/${order.id}/complete`, { code: code === '000000' ? '111111' : '000000' })).status, 400);
  assert.equal((await assistant.patch(`/admin/orders/${order.id}/complete`, { withoutCode: true })).status, 403);
  assert.equal((await assistant.patch(`/admin/orders/${order.id}/complete`, { code })).status, 200);

  await fill(who, ['Atorvastatin 10mg', 1]);
  assert.match((await who.post('/orders', {})).body.error, /should still last/); // 10 tablets, one a day
  await s.db.query(`UPDATE orders SET created_at = NOW() - INTERVAL '40 days' WHERE id = $1`, [order.id]);
  await fill(who, ['Atorvastatin 10mg', 2]);
  assert.equal((await who.post('/orders', {})).status, 409); // only 1 left on the prescription
  await fill(who, ['Atorvastatin 10mg', 1]);
  assert.equal((await who.post('/orders', {})).status, 201);
});
test('an outdated prescription is refused', async () => {
  const who = await s.newPatient('old-rx@example.com');
  const rx = (await s.upload(who)).body.prescription;
  await approve(rx.id, [['Metformin 500mg', 5]]);
  await s.db.query('UPDATE prescriptions SET valid_until = CURRENT_DATE - 1 WHERE id = $1', [rx.id]);
  await fill(who, ['Metformin 500mg']);
  assert.equal((await who.post('/orders', {})).status, 403);
  assert.equal((await who.get('/prescriptions')).body.prescriptions[0].status, 'outdated');
});
test('prescription files are private and checked by content', async () => {
  const who = await s.newPatient('file@example.com'), other = await s.newPatient('nosy@example.com');
  assert.equal((await s.upload(who, Buffer.from('<script>alert(1)</script>'), 'x.pdf')).status, 400);
  const up = await s.upload(who, undefined, '../../evil"\r\nX: y.html', 'text/html');
  const rx = up.body.prescription.id;
  assert.equal((await other.get(`/prescriptions/${rx}/file`)).status, 404);
  assert.equal((await s.call('GET', `/prescriptions/${rx}/file`)).status, 401);
  const mine = await who.get(`/prescriptions/${rx}/file`);
  assert.equal(mine.headers.get('content-type'), 'application/pdf');
  assert.equal(mine.body.subarray(0, 5).toString(), '%PDF-');
  assert.equal((await pharmacist.get(`/admin/prescriptions/${rx}/file`)).status, 200);
  assert.ok((await admin.get('/admin/audit?search=opened')).body.entries.some((e) => e.target === `RX-${String(rx).padStart(4, '0')}`));
  assert.equal(fs.readdirSync(s.config.storageDir).every((f) => /^[0-9a-f-]{36}\.pdf$/.test(f)), true);
  assert.equal((await pharmacist.post(`/admin/prescriptions/${rx}/read`)).status, 503); // no invented reading
  assert.equal((await other.delete(`/prescriptions/${rx}`)).status, 404);
  const files = fs.readdirSync(s.config.storageDir).length;
  assert.equal((await who.delete(`/prescriptions/${rx}`)).status, 200);
  assert.equal(fs.readdirSync(s.config.storageDir).length, files - 1);
});

test('orders nobody collects go back to the shelf, with a notification', async () => {
  const who = await s.newPatient('late@example.com'), before = await stockOf('Diclofenac Gel');
  await fill(who, ['Diclofenac Gel']);
  const { order } = (await who.post('/orders', {})).body;
  await pharmacist.patch(`/admin/orders/${order.id}/ready`, {});
  assert.equal(await orders.housekeeping(), 0);
  await s.db.query(`UPDATE orders SET hold_until = NOW() - INTERVAL '1 hour' WHERE id = $1`, [order.id]);
  assert.equal(await orders.housekeeping(), 1);
  assert.equal(await stockOf('Diclofenac Gel'), before);
  assert.equal((await who.get('/orders')).body.orders[0].status, 'expired');
  assert.equal((await who.get('/notifications')).body.notifications[0].title, 'Order not picked up');
});
test('back in stock and refill reminders come once', async () => {
  const who = await s.newPatient('watch@example.com');
  assert.equal((await who.get('/notifications')).body.notifications.length, 0); // no invented messages
  assert.equal((await who.put(`/watches/${id('Lisinopril 10mg')}`)).status, 200);
  for (const batchNo of ['N1', 'N2']) await assistant.post(`/admin/medicines/${id('Lisinopril 10mg')}/stock`, { reason: 'delivery', amount: 10, batchNo, expiryDate: '2099-01-01' });
  assert.equal((await who.get('/notifications')).body.notifications.filter((n) => n.type === 'stock').length, 1);
  const uid = (await s.db.one(`SELECT firebase_uid u FROM users WHERE email = 'watch@example.com'`)).u;
  const o = await s.db.one(`INSERT INTO orders (user_id, status, completed_at, created_at) VALUES ($1, 'completed', NOW() - INTERVAL '9 days', NOW() - INTERVAL '9 days') RETURNING id`, [uid]);
  await s.db.query('INSERT INTO order_items (order_id, medicine_id, medicine_name, quantity) VALUES ($1, $2, $3, 1)', [o.id, id('Montelukast 10mg'), 'Montelukast 10mg']);
  await orders.housekeeping(); await orders.housekeeping();
  assert.equal((await who.get('/notifications')).body.notifications.filter((n) => n.type === 'refill').length, 1);
});

test('reports, CSV and import', async () => {
  const today = new Date().toISOString().slice(0, 10);
  assert.ok((await admin.get(`/admin/reports/sales?from=2020-01-01&to=2099-01-01`)).body.rows.length > 0);
  assert.equal((await admin.get('/admin/reports/constructor')).status, 404);
  await pharmacist.post('/admin/medicines', { name: '=HYPERLINK("x")', category: 'Test', price: 1 });
  const csv = (await admin.get('/admin/reports/inventory?format=csv')).body.toString();
  assert.match(csv, /"'=HYPERLINK/);
  const send = (text) => s.call('POST', '/admin/medicines/import', { token: tokenOf, raw: text, headers: { 'Content-Type': 'text/csv' } });
  const tokenOf = (await s.call('POST', '/admin/auth/login', { body: { email: 'pharmacist@medivault.test', password: s.PASSWORD } })).body.token;
  assert.equal((await send('name,category,price,stock,expiry_date\n"New, one",Test,12.5,7,2099-01-01\nBad,Test,abc,,')).status, 400);
  assert.equal((await pharmacist.get('/admin/medicines?search=New, one')).body.medicines.length, 0); // all or nothing
  assert.equal((await send('name,category,price,stock,expiry_date\r\n"New, one",Test,12.5,7,2099-01-01\r\nAspirin 300mg,Painkiller,22,,')).body.message, '1 new, 1 updated');
  assert.equal((await pharmacist.get('/admin/medicines?search=New, one')).body.medicines[0].stock, 7);
  assert.equal((await admin.get(`/admin/reports/expiry`)).body.rows.every((r) => r.expiry_date > '2000' && typeof r.expiry_date === 'string'), true, today);
});
test('interaction rules exist once per pair', async () => {
  const body = { medicineAId: id('Warfarin 5mg'), medicineBId: id('Aspirin 300mg'), severity: 'mild', clinicalDescription: 'x' };
  assert.equal((await pharmacist.post('/admin/interactions', body)).status, 409);
  assert.equal((await pharmacist.post('/admin/interactions', { ...body, medicineBId: body.medicineAId })).status, 400);
});
test('a patient can take the data along and delete the account', async () => {
  const who = await s.newPatient('leave@example.com', { phone: '0123' });
  await s.upload(who); await fill(who, ['Vitamin C (Ceevit)']);
  const { order } = (await who.post('/orders', {})).body;
  assert.equal((await who.get('/my-data')).body.orders.length, 1);
  assert.equal((await who.delete('/account', { confirm: 'leave@example.com' })).status, 409);
  await who.delete(`/orders/${order.id}`);
  assert.equal((await who.delete('/account', { confirm: 'x' })).status, 400);
  const files = fs.readdirSync(s.config.storageDir).length;
  assert.equal((await who.delete('/account', { confirm: 'leave@example.com' })).status, 200);
  assert.equal(fs.readdirSync(s.config.storageDir).length, files - 1);
  assert.equal((await who.get('/profile')).status, 401);
  assert.equal((await s.db.one('SELECT user_id FROM orders WHERE id = $1', [order.id])).user_id, 'deleted');
});
test('Firebase: an unconfirmed address opens no existing record and no staff account', async () => {
  // Google's certificate address answers with a key pair made for this test.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-cert-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=test', '-days', '2', '-keyout', `${dir}/k`, '-out', `${dir}/c`], { stdio: 'ignore' });
  const key = fs.readFileSync(`${dir}/k`), certificate = fs.readFileSync(`${dir}/c`, 'utf8');
  fs.rmSync(dir, { recursive: true });
  const realFetch = global.fetch;
  global.fetch = (url, options) => (String(url).includes('securetoken@system') ? Promise.resolve(Response.json({ k1: certificate })) : realFetch(url, options));
  s.config.firebaseProject = 'demo-project';
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const token = (sub, email, verified, more = {}, head = {}) => {
    const now = Math.floor(Date.now() / 1000);
    const text = `${part({ alg: 'RS256', kid: 'k1', ...head })}.${part({ sub, email, email_verified: verified === 'yes', aud: 'demo-project', iss: 'https://securetoken.google.com/demo-project', iat: now, auth_time: now, exp: now + 600, ...more })}`;
    return `${text}.${crypto.sign('RSA-SHA256', Buffer.from(text), key).toString('base64url')}`;
  };
  try {
    assert.equal((await s.call('POST', '/admin/auth/firebase-login', { body: { idToken: token('u1', 'admin@medivault.test', 'no') } })).status, 403);
    assert.equal((await s.call('POST', '/admin/auth/firebase-login', { body: { idToken: token('u1', 'admin@medivault.test', 'yes') } })).status, 200);
    await s.db.query(`INSERT INTO users (email, full_name, allergies) VALUES ('known@example.com', 'Known', 'secret')`);
    assert.equal((await s.as(token('u2', 'known@example.com', 'no')).get('/profile')).status, 403);
    assert.equal((await s.as(token('u2', 'known@example.com', 'yes')).get('/profile')).body.profile.allergies, 'secret');
    assert.equal((await s.as(token('u3', 'patient@medivault.test', 'yes')).get('/profile')).status, 409);
    assert.equal((await s.as('garbage').get('/profile')).status, 401);
    const good = token('u2', 'known@example.com', 'yes'), [h1, , s1] = good.split('.');
    for (const bad of [token('u2', 'known@example.com', 'yes', { exp: 1000 }), token('u2', 'known@example.com', 'yes', { aud: 'other' }), token('u2', 'known@example.com', 'yes', { iss: 'https://evil' }),
      token('u2', 'known@example.com', 'yes', {}, { alg: 'none' }), token('u2', 'known@example.com', 'yes', {}, { kid: 'constructor' }), `${h1}.${part({ sub: 'mv_demo', email: 'x@y.z' })}.${s1}`, `${good.split('.').slice(0, 2).join('.')}.AA`]) {
      assert.equal((await s.as(bad).get('/profile')).status, 401);
    }
    assert.equal((await s.call('POST', '/auth/register', { body: {} })).status, 403);
  } finally { s.config.firebaseProject = ''; global.fetch = realFetch; }
});
test('only known web pages may use the API', async () => {
  const preflight = (origin) => s.call('OPTIONS', '/orders', { headers: { Origin: origin } }).then((r) => r.headers.get('access-control-allow-origin'));
  assert.equal(await preflight('https://evil.example'), null);
  assert.equal(await preflight('http://localhost:5173'), 'http://localhost:5173');
  assert.equal((await s.call('POST', '/auth/login', { raw: '{bad', headers: { 'Content-Type': 'application/json' } })).status, 400);
});
test('every page of the portal and the app gets an answer', async () => {
  for (const url of ['/admin/dashboard', '/admin/counts', '/admin/medicines?status=expiring', '/admin/medicines?status=hidden', '/admin/interactions?severity=severe&search=warf', '/admin/orders?status=completed', '/admin/orders?search=ORD-0001', '/admin/prescriptions?status=pending', '/admin/prescriptions?search=RX-0001',
    '/admin/reports/reorder', '/admin/reports/expiry', '/admin/reports/inventory', '/admin/team', '/admin/audit', '/admin/auth/me', '/admin/auth/options', `/admin/medicines/${id('Aspirin 300mg')}/stock`]) {
    const r = await admin.get(url); assert.equal(r.status, 200, `${url} ${JSON.stringify(r.body)}`);
  }
  for (const url of ['/dashboard', '/cart', '/orders', '/prescriptions', '/notifications', '/settings', '/watches', '/my-data', '/health']) assert.equal((await patient.get(url)).status, 200, url);
  const { days } = (await admin.get('/admin/dashboard')).body;
  assert.equal(days.length, 14);
  assert.match(days[0].day, /^\d{4}-\d\d-\d\d$/);
});
