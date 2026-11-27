const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../js/validators.js');

test('Currency arithmetic prevents floating-point drift (0.1 + 0.2)', () => {
  const totalCents = V.toCents(0.1) + V.toCents(0.2);
  assert.equal(V.fromCents(totalCents), 0.3);
  assert.equal(V.computeLineTotal(3, 1.1), 3.3);
  assert.equal(V.computeLineTotal(0.75, 8.99), 6.74);
});

test('parseLocaleNumber handles dots, commas, thousands, and rejects invalid inputs', () => {
  assert.equal(V.parseLocaleNumber('150.50'), 150.5);
  assert.equal(V.parseLocaleNumber('150,50'), 150.5);
  assert.equal(V.parseLocaleNumber('1.250,75'), 1250.75);
  assert.equal(V.parseLocaleNumber('1,250.75'), 1250.75);
  assert.ok(Number.isNaN(V.parseLocaleNumber('1e5')));
  assert.ok(Number.isNaN(V.parseLocaleNumber('$120')));
  assert.ok(Number.isNaN(V.parseLocaleNumber('12,34,56')));
  assert.ok(Number.isNaN(V.parseLocaleNumber('')));
});

test('Email, Password & DisplayName validations enforce strict bounds', () => {
  assert.equal(V.validateEmail('  Ana.Garcia@Example.COM  ').value, 'ana.garcia@example.com');
  assert.equal(V.validateEmail('invalido@').valid, false);
  assert.equal(V.validateEmail('').valid, false);

  assert.equal(V.validatePassword('   ').valid, false);
  assert.equal(V.validatePassword('12345').valid, false);
  assert.equal(V.validatePassword('segura123', { confirm: 'otra123' }).valid, false);
  assert.equal(V.validatePassword('segura123', { confirm: 'segura123' }).valid, true);

  assert.equal(V.validateDisplayName('A').valid, false);
  assert.equal(V.validateDisplayName('  María   López  ').value, 'María López');
});

test('Budget validation rejects zero, negative, non-numeric, and extreme values', () => {
  assert.equal(V.validateBudget('0').valid, false);
  assert.equal(V.validateBudget('-50').valid, false);
  assert.equal(V.validateBudget('abc').valid, false);
  assert.equal(V.validateBudget('100000001').valid, false);
  assert.equal(V.validateBudget('250,456').value, 250.46);
});

test('Quantity validation distinguishes discrete units vs fractional weight/volume', () => {
  assert.equal(V.validateQuantity('2', 'u').valid, true);
  assert.equal(V.validateQuantity('1.5', 'u').valid, false);
  assert.equal(V.validateQuantity('1.5', 'paq').valid, false);
  assert.equal(V.validateQuantity('0.75', 'kg').value, 0.75);
  assert.equal(V.validateQuantity('1.25', 'L').value, 1.25);
  assert.equal(V.validateQuantity('0', 'kg').valid, false);
  assert.equal(V.validateQuantity('10000', 'g').valid, false);
});

test('Item validation detects accent-insensitive duplicates and enforces list cap', () => {
  const existing = [{ id: '1', name: 'Jamón serrano', quantity: 1, unit: 'paq' }];
  const res = V.validateItemInput(
    {
      name: '  jamon   serrano ',
      quantity: '2',
      unit: 'paq',
      category: 'Carnes y Pescado',
      estimatedUnitPrice: '4.50'
    },
    existing
  );
  assert.equal(res.valid, true);
  assert.equal(res.duplicate.id, '1');

  // Enforcing 200 items limit
  const fullList = Array.from({ length: 200 }, (_, i) => ({ id: String(i), name: 'Item ' + i }));
  const overCap = V.validateItemInput(
    { name: 'Nuevo', quantity: '1', unit: 'u', category: 'Otros', estimatedUnitPrice: '' },
    fullList
  );
  assert.equal(overCap.valid, false);
  assert.ok(overCap.errors._form);
});

test('Check-off validation requires price > 0 unless isFree is explicitly checked, and supports total pricing mode', () => {
  const zeroDenied = V.validateCheckOffInput({
    unit: 'u',
    pricingMode: 'unit',
    quantity: '2',
    priceInput: '0',
    isFree: false
  });
  assert.equal(zeroDenied.valid, false);

  const zeroAllowedPromo = V.validateCheckOffInput({
    unit: 'u',
    pricingMode: 'unit',
    quantity: '2',
    priceInput: '',
    isFree: true
  });
  assert.equal(zeroAllowedPromo.valid, true);
  assert.equal(zeroAllowedPromo.value.actualLineTotal, 0);

  const totalPkg = V.validateCheckOffInput({
    unit: 'kg',
    pricingMode: 'total',
    quantity: '0.8',
    priceInput: '6.40',
    isFree: false
  });
  assert.equal(totalPkg.valid, true);
  assert.equal(totalPkg.value.actualLineTotal, 6.4);
  assert.equal(totalPkg.value.actualUnitPrice, 8);
});

test('Session summary accurately computes spent, remaining, warning, over-budget, and projection', () => {
  const session = {
    budget: 100,
    items: [
      { quantity: 2, estimatedUnitPrice: 10, actualUnitPrice: 12, actualLineTotal: 24, checked: true },
      { quantity: 1, estimatedUnitPrice: 70, actualUnitPrice: 65, actualLineTotal: 65, checked: true },
      { quantity: 2, estimatedUnitPrice: 10, actualUnitPrice: null, actualLineTotal: null, checked: false }
    ]
  };
  const s = V.computeSessionSummary(session);
  assert.equal(s.spent, 89);
  assert.equal(s.remaining, 11);
  assert.equal(s.status, 'warning'); // 89% >= 85%
  assert.equal(s.projected, 109);
  assert.equal(s.projectedOver, true);
  assert.equal(s.checkedCount, 2);
  assert.equal(s.pendingCount, 1);

  const overSession = {
    budget: 50,
    items: [{ quantity: 1, actualUnitPrice: 55.25, actualLineTotal: 55.25, checked: true }]
  };
  const os = V.computeSessionSummary(overSession);
  assert.equal(os.isOverBudget, true);
  assert.equal(os.overAmount, 5.25);
  assert.equal(os.status, 'over');
});

test('Finalize purchase blocks 0 checked items and invalid calendar dates (e.g. Feb 30)', () => {
  const emptySession = { budget: 100, items: [{ checked: false }] };
  const r1 = V.validateFinalizePurchase({ title: 'Compra', storeName: '', date: '2026-11-27' }, emptySession);
  assert.equal(r1.valid, false);
  assert.ok(r1.errors._form);

  const validSession = { budget: 100, items: [{ checked: true, actualLineTotal: 15 }] };
  const badDate = V.validateFinalizePurchase({ title: 'Compra', storeName: '', date: '2026-02-30' }, validSession);
  assert.equal(badDate.valid, false);
  assert.ok(badDate.errors.date);

  const ok = V.validateFinalizePurchase({ title: 'Súper', storeName: 'Costco', date: '2026-11-27', keepPending: true }, validSession);
  assert.equal(ok.valid, true);
});

test('Date range filter rejects inverted ranges', () => {
  assert.equal(V.validateDateRange('2026-11-28', '2026-11-01').valid, false);
  assert.equal(V.validateDateRange('2026-11-01', '2026-11-28').valid, true);
});

test('Firebase config parser accepts both strict JSON and Firebase Console JS snippet', () => {
  const jsSnippet = `
    const firebaseConfig = {
      apiKey: "AIzaSyDemoKey123456",
      authDomain: 'kart-app.firebaseapp.com',
      projectId: "kart-app",
      appId: "1:999:web:abc123",
    };
  `;
  const parsed = V.parseAndValidateFirebaseConfig(jsSnippet);
  assert.equal(parsed.valid, true);
  assert.equal(parsed.value.projectId, 'kart-app');

  const missingKeys = V.parseAndValidateFirebaseConfig('{ "apiKey": "12345" }');
  assert.equal(missingKeys.valid, false);
});

test('XSS escaping & CSV formula injection protection work properly', () => {
  assert.equal(V.escapeHtml('<img src=x onerror="alert(1)">'), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
  assert.equal(V.escapeCsvCell('=CMD()'), "'=CMD()");
  assert.equal(V.escapeCsvCell('Pan, "fresco"'), '"Pan, ""fresco"""');
});

test('Backup payload validation rejects malformed items or invalid budgets', () => {
  assert.equal(V.validateBackupPayload({ app: 'OTHER', version: 1 }).valid, false);
  const badBudget = V.validateBackupPayload({
    app: 'KART',
    version: 1,
    activeSession: { title: 'Test', budget: -10, items: [] }
  });
  assert.equal(badBudget.valid, false);

  const good = V.validateBackupPayload({
    app: 'KART',
    version: 1,
    profile: { displayName: 'Ana', currency: '€', defaultBudget: 200 },
    activeSession: {
      title: 'Semanal',
      budget: 180,
      mode: 'planning',
      items: [{ id: '1', name: 'Leche', quantity: 2, unit: 'L', category: 'Lácteos y Huevos', checked: false }]
    },
    history: []
  });
  assert.equal(good.valid, true);
});

test('HTML/JS integrity: every DOM ID and error slot referenced by app.js exists in index.html', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');

  const htmlIds = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
  const errorSlots = new Set([...html.matchAll(/data-error-for="([^"]+)"/g)].map((m) => m[1]));

  const jsIdRefs = [...js.matchAll(/\$\('([^']+)'\)/g)].map((m) => m[1]);
  const missingIds = [...new Set(jsIdRefs.filter((id) => !htmlIds.has(id)))];
  assert.deepEqual(missingIds, [], 'Missing DOM IDs in index.html: ' + missingIds.join(', '));

  const jsErrRefs = [...js.matchAll(/setFieldError\('([^']+)'/g)].map((m) => m[1]);
  const missingErrSlots = [...new Set(jsErrRefs.filter((id) => !errorSlots.has(id)))];
  assert.deepEqual(missingErrSlots, [], 'Missing data-error-for slots: ' + missingErrSlots.join(', '));
});

