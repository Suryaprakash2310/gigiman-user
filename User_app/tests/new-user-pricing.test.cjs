const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');

const repoRoot = path.resolve(__dirname, '..');

function loadNewUserPricing() {
  const source = readFileSync(path.join(repoRoot, 'src/utils/newUserPricing.ts'), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  });
  const mod = { exports: {} };
  runInNewContext(outputText, {
    exports: mod.exports,
    module: mod,
  });
  return mod.exports;
}

const { countUserBookings, extractNewUserOfferConfig, resolveNewUserPricing } = loadNewUserPricing();

test('countUserBookings excludes cancelled, failed, and refunded bookings', () => {
  const count = countUserBookings([
    { status: 'completed' },
    { status: 'cancelled' },
    { status: 'failed' },
    { status: 'refunded' },
    { status: 'scheduled' },
  ]);
  assert.equal(count, 2);
});

test('countUserBookings respects higher backend booking count', () => {
  const count = countUserBookings([{ status: 'completed' }], 3);
  assert.equal(count, 3);
});

test('resolveNewUserPricing applies flat specialPrice up to dynamic maxBookings', () => {
  const config = { maxBookings: 2, specialPrice: 199 };

  const first = resolveNewUserPricing(499, 1, 0, config);
  assert.equal(first.isEligible, true);
  assert.equal(first.bookingNumber, 1);
  assert.equal(first.remainingEligibleBookings, 2);
  assert.equal(first.totalPrice, 199);
  assert.equal(first.savings, 300);

  const second = resolveNewUserPricing(499, 2, 1, config);
  assert.equal(second.isEligible, true);
  assert.equal(second.bookingNumber, 2);
  assert.equal(second.remainingEligibleBookings, 1);
  assert.equal(second.totalPrice, 398);

  const third = resolveNewUserPricing(499, 1, 2, config);
  assert.equal(third.isEligible, false);
  assert.equal(third.totalPrice, 499);
  assert.equal(third.savings, 0);
});

test('resolveNewUserPricing supports per-booking tierPrices with different amounts', () => {
  const config = {
    maxBookings: 3,
    tierPrices: [
      { bookingNumber: 1, price: 99 },
      { bookingNumber: 2, discountPercent: 30 },
      { bookingNumber: 3, discountAmount: 50 },
    ],
  };

  const b1 = resolveNewUserPricing(500, 1, 0, config);
  assert.equal(b1.isEligible, true);
  assert.equal(b1.totalPrice, 99);

  const b2 = resolveNewUserPricing(500, 1, 1, config);
  assert.equal(b2.isEligible, true);
  assert.equal(b2.totalPrice, 350);

  const b3 = resolveNewUserPricing(500, 1, 2, config);
  assert.equal(b3.isEligible, true);
  assert.equal(b3.totalPrice, 450);

  const b4 = resolveNewUserPricing(500, 1, 3, config);
  assert.equal(b4.isEligible, false);
  assert.equal(b4.totalPrice, 500);
});

test('extractNewUserOfferConfig prefers item-level config over fallback', () => {
  const item = { newUserPrice: 99, newUserBookingLimit: 1 };
  const fallback = { specialPrice: 199, maxBookings: 2 };
  const resolved = extractNewUserOfferConfig(item, fallback);
  assert.equal(resolved.newUserPrice, 99);
  assert.equal(resolved.newUserBookingLimit, 1);
  assert.equal(extractNewUserOfferConfig({}, fallback), fallback);
});
