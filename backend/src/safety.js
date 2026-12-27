// Checks before an order: allergies, interactions, the same substance twice, and
// packs that should still last. They support the pharmacist, who always decides;
// a medicine that is not in the table below is only matched by its own name.
const CLASSES = {
  penicillin: ['amoxicillin', 'ampicillin', 'penicillin', 'flucloxacillin', 'cloxacillin', 'co-amoxiclav', 'phenoxymethylpenicillin', 'piperacillin'],
  cephalosporin: ['cefuroxime', 'cefixime', 'ceftriaxone', 'cephalexin', 'cephradine', 'cefadroxil', 'cefpodoxime', 'cefaclor'],
  macrolide: ['azithromycin', 'clarithromycin', 'erythromycin'],
  quinolone: ['ciprofloxacin', 'levofloxacin', 'moxifloxacin'],
  tetracycline: ['doxycycline', 'tetracycline'],
  sulfonamide: ['sulfamethoxazole', 'co-trimoxazole', 'sulfadiazine'],
  nsaid: ['ibuprofen', 'aspirin', 'diclofenac', 'naproxen', 'ketorolac', 'indomethacin', 'aceclofenac', 'etoricoxib', 'celecoxib', 'mefenamic acid'],
  'ace inhibitor': ['lisinopril', 'enalapril', 'ramipril', 'captopril', 'perindopril'],
  arb: ['losartan', 'valsartan', 'telmisartan', 'olmesartan'],
  'calcium channel blocker': ['amlodipine', 'nifedipine', 'diltiazem', 'verapamil'],
  'beta blocker': ['atenolol', 'bisoprolol', 'metoprolol', 'propranolol', 'carvedilol'],
  statin: ['atorvastatin', 'rosuvastatin', 'simvastatin', 'pravastatin'],
  'proton pump inhibitor': ['omeprazole', 'esomeprazole', 'pantoprazole', 'rabeprazole', 'lansoprazole'],
  antihistamine: ['cetirizine', 'levocetirizine', 'loratadine', 'fexofenadine', 'desloratadine', 'chlorpheniramine'],
  anticoagulant: ['warfarin', 'rivaroxaban', 'apixaban', 'dabigatran'],
  biguanide: ['metformin'],
  sulfonylurea: ['gliclazide', 'glimepiride', 'glibenclamide', 'glipizide'],
  'dpp-4 inhibitor': ['sitagliptin', 'linagliptin', 'vildagliptin'],
  'leukotriene antagonist': ['montelukast'],
  'beta-2 agonist': ['salbutamol', 'salmeterol', 'levosalbutamol'],
  analgesic: ['paracetamol', 'acetaminophen'],
};
const CLASS_OF = Object.fromEntries(Object.entries(CLASSES).flatMap(([group, names]) => names.map((name) => [name, group])));
const ALLERGY_WORDS = {
  penicillins: 'penicillin', cephalosporins: 'cephalosporin', nsaids: 'nsaid', sulfa: 'sulfonamide', sulpha: 'sulfonamide', 'sulfa drugs': 'sulfonamide',
  macrolides: 'macrolide', quinolones: 'quinolone', statins: 'statin', acetaminophen: 'paracetamol', panadol: 'paracetamol', napa: 'paracetamol',
};
// Two of these at once is nearly always a mistake, not a treatment plan.
const NO_DOUBLE = new Set(['nsaid', 'anticoagulant', 'statin', 'proton pump inhibitor', 'antihistamine', 'ace inhibitor', 'penicillin', 'macrolide']);

const known = Object.keys(CLASS_OF).sort((a, b) => b.length - a.length);
function guess(name) {
  const low = String(name || '').toLowerCase();
  return known.find((k) => new RegExp(`(^|[^a-z])${k}([^a-z]|$)`).test(low))
    || low.replace(/\(.*?\)/g, ' ').replace(/\b\d+([.,]\d+)?\s*(mg|mcg|g|ml|iu|%)?\b/g, ' ').replace(/\b(tablets?|capsules?|gel|syrup|inhaler|cream|injection|drops)\b/g, ' ').replace(/\s+/g, ' ').trim();
}
function describe(medicine) {
  const ingredient = (medicine.ingredient || guess(medicine.name)).toLowerCase().trim();
  return { ...medicine, ingredient, drugClass: (medicine.drug_class || CLASS_OF[ingredient] || '').toLowerCase() };
}
/** One allergy per comma, semicolon or line; "no", "none" and "NKDA" mean none. */
function allergyList(value) {
  return String(value || '').split(/[,;\n/]| and /i).map((s) => s.trim().toLowerCase().replace(/\s*(allergy|allergic)$/, '')).filter((s) => s.length > 2 && !/^(no|none|nil|nkda|n\/a|no known.*)$/.test(s))
    .map((s) => ALLERGY_WORDS[s] || s);
}

function allergyFindings(medicine, allergies) {
  const m = describe(medicine), found = [];
  for (const allergy of allergyList(allergies)) {
    const word = new RegExp(`(^|[^a-z])${allergy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z]|$)`);
    if (m.ingredient === allergy || m.drugClass === allergy || CLASS_OF[allergy] && CLASS_OF[allergy] === m.drugClass && ['penicillin', 'nsaid', 'cephalosporin', 'sulfonamide'].includes(m.drugClass) || word.test(m.name.toLowerCase())) {
      found.push({ kind: 'allergy', severity: 'severe', medicines: [m.name], message: `${m.name} matches the allergy "${allergy}" in the profile.` });
    } else if ((allergy === 'penicillin' || CLASS_OF[allergy] === 'penicillin') && m.drugClass === 'cephalosporin') {
      found.push({ kind: 'allergy', severity: 'moderate', medicines: [m.name], message: `${m.name} is related to penicillin. A few people with a penicillin allergy also react to it; the pharmacist should know how severe the earlier reaction was.` });
    }
  }
  return found;
}

/**
 * @param cart     medicines being ordered
 * @param current  medicines from the last weeks: { ...medicine, days_left, ordered_at }
 * @param rules    interaction rules with name/ingredient of both sides
 */
function check({ cart, current = [], rules = [], allergies = '' }) {
  const wanted = cart.map(describe), taking = current.map(describe), findings = [];
  for (const m of wanted) findings.push(...allergyFindings(m, allergies));

  const seen = new Set();
  const pairs = [];
  wanted.forEach((a, i) => {
    wanted.slice(i + 1).forEach((b) => pairs.push([a, b, false]));
    taking.filter((b) => !wanted.some((w) => w.id === b.id)).forEach((b) => pairs.push([a, b, true]));
  });
  for (const [a, b, earlier] of pairs) {
    const key = [a.ingredient, b.ingredient].sort().join('|');
    if (seen.has(key)) continue;
    const suffix = earlier ? ` (${b.name} was ordered recently)` : '';
    if (a.ingredient === b.ingredient) {
      seen.add(key);
      findings.push({ kind: 'duplicate', severity: 'moderate', medicines: [a.name, b.name], message: `${a.name} and ${b.name} contain the same substance${suffix}. Together the dose may be too high.` });
      continue;
    }
    const order = { severe: 3, moderate: 2, mild: 1 };
    const rule = rules.map((r) => ({ ...r, a: describe({ name: r.a_name, ingredient: r.a_ingredient }).ingredient, b: describe({ name: r.b_name, ingredient: r.b_ingredient }).ingredient }))
      .filter((r) => [r.a, r.b].sort().join('|') === key).sort((x, y) => order[y.severity] - order[x.severity])[0];
    if (rule) {
      seen.add(key);
      findings.push({ kind: 'interaction', severity: rule.severity, medicines: [a.name, b.name], message: `${a.name} + ${b.name}${suffix}: ${rule.clinical_description}` });
    } else if (a.drugClass && a.drugClass === b.drugClass && NO_DOUBLE.has(a.drugClass)) {
      seen.add(key);
      findings.push({ kind: 'duplicate', severity: 'moderate', medicines: [a.name, b.name], message: `${a.name} and ${b.name} belong to the same group (${a.drugClass})${suffix}. They are rarely taken together.` });
    }
  }
  for (const m of wanted) {
    const earlier = taking.filter((t) => t.ingredient === m.ingredient && t.days_left > 0).sort((x, y) => y.days_left - x.days_left)[0];
    if (earlier) findings.push({ kind: 'too_early', severity: 'severe', medicines: [m.name], message: `The last pack of ${earlier.name} should still last ${earlier.days_left} more day${earlier.days_left === 1 ? '' : 's'}. If you need more, please speak to the pharmacist.` });
  }
  const rank = { severe: 0, moderate: 1, mild: 2 };
  return findings.sort((a, b) => rank[a.severity] - rank[b.severity]);
}
module.exports = { check, describe, guess, allergyFindings, allergyList, CLASSES };
