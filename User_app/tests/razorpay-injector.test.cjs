const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');

const repoRoot = path.resolve(__dirname, '..');

function loadModule(relPath, mocks = {}) {
  const source = readFileSync(path.join(repoRoot, relPath), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  });
  const mod = { exports: {} };
  runInNewContext(outputText, {
    exports: mod.exports,
    module: mod,
    require: (id) => {
      if (id in mocks) return mocks[id];
      throw new Error(`Unexpected require: ${id}`);
    },
  });
  return mod.exports;
}

const { injectRazorpayData } = loadModule('src/utils/razorpayInjector.ts');
const { razorpayHTML } = loadModule('src/utils/razorpayTemplate.ts', {
  'react-native': { Linking: { canOpenURL: async () => false, openURL: async () => {} } },
});

test('injectRazorpayData escapes JS/HTML special characters and normalizes phone', () => {
  const html = injectRazorpayData({
    htmlTemplate: razorpayHTML,
    keyId: 'rzp_test_123',
    amountPaise: 19900,
    orderId: 'order_abc123',
    serviceName: 'AC "Deep" Clean\nService',
    itemTotal: 199,
    convenienceFee: 0,
    prefillName: 'Kiran "Test"\nUser',
    prefillEmail: 'kiran@example.com',
    prefillContact: '+91 98765-43210',
  });

  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'Expected <script> block in generated HTML');

  // Verify the generated script parses cleanly as valid JavaScript (no broken quotes/newlines)
  const sandbox = {
    document: {
      readyState: 'loading',
      getElementById: () => ({ style: {}, textContent: '' }),
    },
    window: { addEventListener: () => {} },
    setTimeout: () => {},
  };
  runInNewContext(scriptMatch[1], sandbox);

  assert.equal(sandbox.options.key, 'rzp_test_123');
  assert.equal(sandbox.options.amount, 19900);
  assert.equal(sandbox.options.order_id, 'order_abc123');
  assert.equal(sandbox.options.prefill.name, 'Kiran "Test"\nUser');
  assert.equal(sandbox.options.prefill.contact, '+919876543210');
  assert.equal(sandbox.options.notes.service, 'AC "Deep" Clean\nService');
  assert.ok(html.includes('AC &quot;Deep&quot; Clean'), 'Expected HTML-escaped service name');
});
