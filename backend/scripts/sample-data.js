// The catalogue of version 1 with invented people, for the demo and the tests.
const auth = require('../src/auth');
const db = require('../src/db');
const storage = require('../src/storage');

const M = [ // name, rx, category, description, stock, days until expiry, price, pack, days per pack
  ['Amoxicillin 500mg', 1, 'Antibiotic', 'Penicillin antibiotic for bacterial infections of the airways, urinary tract and skin.', 150, 380, 70, '10 capsules', 0],
  ['Ibuprofen 400mg', 0, 'Painkiller', 'Relieves pain, fever and inflammation. Take it with food.', 20, 320, 40, '10 tablets', 0],
  ['Aspirin 300mg', 0, 'Painkiller', 'For pain and fever. Also thins the blood.', 300, 350, 20, '10 tablets', 0],
  ['Warfarin 5mg', 1, 'Anticoagulant', 'Prevents blood clots. Needs regular INR checks.', 30, 60, 55, '10 tablets', 0],
  ['Lisinopril 10mg', 1, 'Blood pressure', 'ACE inhibitor for high blood pressure and heart failure.', 0, 0, 80, '10 tablets', 10],
  ['Metformin 500mg', 1, 'Diabetes', 'First medicine for type 2 diabetes. Lowers the blood sugar.', 500, 520, 45, '10 tablets', 5],
  ['Cetirizine 10mg', 0, 'Antihistamine', 'For watery eyes, a runny nose, itching and sneezing.', 120, 420, 30, '10 tablets', 0],
  ['Omeprazole 20mg', 0, 'Antacid', 'Lowers stomach acid. For reflux and stomach ulcers.', 85, 40, 70, '14 capsules', 0],
  ['Azithromycin 500mg', 1, 'Antibiotic', 'Macrolide antibiotic for infections of the lungs and ears.', 120, 480, 210, '6 tablets', 0],
  ['Cefuroxime 500mg', 1, 'Antibiotic', 'Cephalosporin antibiotic for infections of the airways and skin.', 85, 480, 400, '10 tablets', 0],
  ['Amlodipine 5mg', 1, 'Blood pressure', 'Calcium channel blocker for high blood pressure and angina.', 250, 480, 75, '14 tablets', 14],
  ['Atorvastatin 10mg', 1, 'Cholesterol', 'Statin that lowers the LDL cholesterol.', 180, 480, 100, '10 tablets', 10],
  ['Esomeprazole 20mg', 0, 'Antacid', 'Lowers stomach acid. For reflux and stomach ulcers.', 300, 480, 98, '14 capsules', 0],
  ['Pantoprazole 40mg', 0, 'Antacid', 'Lowers stomach acid. For reflux and stomach ulcers.', 240, 480, 98, '14 tablets', 0],
  ['Montelukast 10mg', 1, 'Respiratory', 'Prevents asthma symptoms and hay fever.', 150, 480, 160, '10 tablets', 10],
  ['Salbutamol Inhaler', 1, 'Respiratory', 'Opens the airways quickly in asthma and COPD.', 45, 480, 250, '1 inhaler, 200 puffs', 0],
  ['Vitamin C (Ceevit)', 0, 'Vitamins', 'Chewable vitamin C.', 400, 480, 19, '10 chewable tablets', 0],
  ['B-Complex', 0, 'Vitamins', 'Vitamins B1, B6 and B12.', 200, 480, 90, '30 tablets', 0],
  ['Paracetamol 500mg (Napa)', 0, 'Painkiller', 'For pain and fever. Not more than 4 g in a day.', 600, 480, 12, '10 tablets', 0],
  ['Diclofenac Gel', 0, 'Painkiller', 'Gel for painful joints and muscles.', 60, 480, 80, '1 tube, 50 g', 0],
  ['Sitagliptin 50mg', 1, 'Diabetes', 'DPP-4 inhibitor for type 2 diabetes.', 90, 480, 160, '10 tablets', 10],
  ['Fexofenadine 120mg', 0, 'Antihistamine', 'For hay fever and itching. Makes less sleepy.', 140, 480, 90, '10 tablets', 0],
];
const R = [
  ['Aspirin 300mg', 'Warfarin 5mg', 'severe', 'Both make bleeding more likely. Together they can cause dangerous bleeding.'],
  ['Ibuprofen 400mg', 'Warfarin 5mg', 'severe', 'Ibuprofen can cause stomach bleeding, and Warfarin makes any bleeding worse.'],
  ['Ibuprofen 400mg', 'Aspirin 300mg', 'moderate', 'Ibuprofen can weaken the protection of the heart by low-dose Aspirin, and the risk of stomach bleeding rises.'],
  ['Amlodipine 5mg', 'Lisinopril 10mg', 'mild', 'Both lower the blood pressure. This is often wanted, but watch for dizziness.'],
  ['Azithromycin 500mg', 'Warfarin 5mg', 'moderate', 'Azithromycin may strengthen the effect of Warfarin and raise the risk of bleeding. Check the INR during and after the course.'],
  ['Metformin 500mg', 'Ibuprofen 400mg', 'mild', 'With weak kidneys, Ibuprofen can slow the removal of Metformin from the body.'],
];
const PASSWORD = 'medivault-demo';

async function fill() {
  const ids = {};
  for (const [name, rx, category, description, stock, days, price, pack, last] of M) {
    ids[name] = (await db.one('INSERT INTO medicines (name, rx, category, description, price, pack_size, dose_interval_days) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id', [name, Boolean(rx), category, description, price, pack, last])).id;
    if (stock) await db.query(`INSERT INTO medicine_batches (medicine_id, batch_no, expiry_date, quantity) VALUES ($1, 'OPENING', CURRENT_DATE + $2::int, $3)`, [ids[name], days, stock]);
  }
  for (const [a, b, severity, text] of R) await db.query('INSERT INTO drug_interactions (medicine_a_id, medicine_b_id, severity, clinical_description) VALUES ($1, $2, $3, $4)', [ids[a], ids[b], severity, text]);
  const { hash, salt } = await auth.hashPassword(PASSWORD);
  for (const [name, email, role] of [['Demo Admin', 'admin@medivault.test', 'System Administrator'], ['Demo Pharmacist', 'pharmacist@medivault.test', 'Pharmacist'], ['Demo Assistant', 'assistant@medivault.test', 'Assistant']]) {
    await db.query('INSERT INTO staff_users (full_name, email, role, password_hash, password_salt) VALUES ($1, $2, $3, $4, $5)', [name, email, role, hash, salt]);
  }
  await db.query(`INSERT INTO users (firebase_uid, email, full_name, phone, blood_group, allergies, password_hash) VALUES ('mv_demo', 'patient@medivault.test', 'Demo Patient', '01700 000000', 'B+', 'Penicillin', $1)`, [`${salt}:${hash}`]);
  return ids;
}
/** A one-page PDF that says it is a sample. */
function samplePdf(lines) {
  const body = `BT /F1 16 Tf 60 760 Td 26 TL ${lines.map((l) => `(${l.replace(/[()\\]/g, '\\$&')}) Tj T*`).join(' ')} ET`;
  const parts = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${body.length} >>\nstream\n${body}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n'; const at = [];
  parts.forEach((p, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${p}\nendobj\n`; });
  const x = out.length;
  return Buffer.from(`${out}xref\n0 6\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}trailer << /Size 6 /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`);
}
async function activity(ids) {
  const orders = require('../src/orders');
  const user = await db.one(`SELECT * FROM users WHERE firebase_uid = 'mv_demo'`);
  const file = samplePdf(['SAMPLE - NOT A REAL PRESCRIPTION', 'Patient: Demo Patient', 'Amlodipine 5 mg   1-0-0   28 days', 'Atorvastatin 10 mg   0-0-1   30 days']);
  const add = async (status) => db.one(`INSERT INTO prescriptions (user_id, file_name, file_type, file_size_bytes, storage_key, status, patient_name, patient_email) VALUES ('mv_demo', 'sample-prescription.pdf', 'application/pdf', $1, $2, $3, 'Demo Patient', $4) RETURNING id`, [file.length, (await storage.save(file)).key, status, user.email]);
  const approved = await add('approved');
  await db.query(`UPDATE prescriptions SET valid_until = CURRENT_DATE + 150, reviewed_at = NOW(), reviewed_by = (SELECT id FROM staff_users WHERE role = 'Pharmacist'), doctor_name = 'Dr. Sample' WHERE id = $1`, [approved.id]);
  for (const [name, n, how] of [['Amlodipine 5mg', 4, '1 in the morning'], ['Atorvastatin 10mg', 3, '1 in the evening']]) await db.query('INSERT INTO prescription_items VALUES ($1, $2, $3, $4)', [approved.id, ids[name], n, how]);
  const history = [[12, 'completed', [['Paracetamol 500mg (Napa)', 2]]], [9, 'completed', [['Cetirizine 10mg', 1], ['Vitamin C (Ceevit)', 3]]], [6, 'completed', [['Paracetamol 500mg (Napa)', 1]]], [3, 'ready_for_pickup', [['Diclofenac Gel', 1]]], [1, 'pending_pickup', [['Amlodipine 5mg', 2]]]];
  for (const [ago, status, items] of history) {
    for (const [name, n] of items) await db.query('INSERT INTO cart_items (user_id, medicine_id, quantity) VALUES ($1, $2, $3)', ['mv_demo', ids[name], n]);
    const order = await orders.place(user, { acknowledged: true });
    if (status !== 'pending_pickup') await orders.step.ready(order.id, null);
    if (status === 'completed') await orders.step.complete(order.id, order.pickup_code);
    await db.query(`UPDATE orders SET created_at = NOW() - $2::int * INTERVAL '1 day', completed_at = CASE WHEN completed_at IS NULL THEN NULL ELSE NOW() - $2::int * INTERVAL '1 day' END WHERE id = $1`, [order.id, ago]);
  }
  await add('submitted');
}
module.exports = { fill, activity, samplePdf, PASSWORD };
if (require.main === module) throw new Error('Use `npm run demo`');
