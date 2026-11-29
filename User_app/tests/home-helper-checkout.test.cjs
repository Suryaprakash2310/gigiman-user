const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

for (const extension of ['.ts', '.tsx']) {
  require.extensions[extension] = (module, filename) => {
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      fileName: filename,
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    });
    module._compile(outputText, filename);
  };
}

const feature = '../src/features/homeHelper/';
const contract = require(feature + 'contract');
const { checkoutRequest, reserveCheckout, reconcileCheckout, attemptStorageKey } = require(feature + 'checkout');
const query = { date: '2026-11-30', region: 'trichy', mode: 'scheduled', serviceCategoryId: 'pkg-60' };
const start = '2026-11-30T03:30:00.000Z';
const selection = {
  query,
  request: checkoutRequest({ address: 'Flat 1, Trichy', coordinates: [78.7, 10.8] }, query.mode, start, 'Home Helper 60'),
};
const evidence = { razorpayOrderId: 'order_a1', razorpayPaymentId: 'pay_b1', razorpaySignature: 'a'.repeat(64) };
const status = (paymentState, extra) => ({ paymentState, fulfillmentState: 'NONE', ...extra });
const booked = (paymentState, extra) => ({
  _id: 'booking-1', totalPrice: 249, capacityCheckout: status(paymentState, extra),
});
const failure = (status, message) => ({ response: { status, data: { message } } });

function loadMocked(path, mocks) {
  const load = Module._load;
  delete require.cache[require.resolve(path)];
  Module._load = function (name, ...args) {
    return Object.hasOwn(mocks, name) ? mocks[name] : load.call(this, name, ...args);
  };
  try {
    return require(path);
  } finally {
    Module._load = load;
  }
}

function backend(handlers = {}) {
  const disk = { attempt: undefined };
  const transport = {
    read: async () => disk.attempt && JSON.parse(disk.attempt),
    write: async attempt => { disk.attempt = JSON.stringify(attempt); },
    clear: async () => { disk.attempt = undefined; },
    reserve: async () => 'booking-1',
    details: async () => booked('READY'),
    verify: async () => {},
    ...handlers,
  };
  return { disk, transport };
}

function hooks() {
  let cursor;
  const slots = [];
  const pending = [];
  const depsChanged = (last, next) => !last || next.some((value, i) => !Object.is(value, last[i]));
  const react = {
    useRef(value) { return slots[cursor++] ||= { current: value }; },
    useState(initial) {
      const index = cursor++;
      slots[index] ||= { value: typeof initial === 'function' ? initial() : initial };
      return [slots[index].value, value => {
        slots[index].value = typeof value === 'function' ? value(slots[index].value) : value;
      }];
    },
    useMemo(fn, deps) {
      const index = cursor++;
      if (depsChanged(slots[index]?.deps, deps)) slots[index] = { deps, value: fn() };
      return slots[index].value;
    },
    useCallback(fn, deps) { return react.useMemo(() => fn, deps); },
    useEffect(fn, deps) {
      const index = cursor++;
      if (depsChanged(slots[index]?.deps, deps)) {
        pending.push(() => {
          slots[index]?.cleanup?.();
          slots[index] = { deps, cleanup: fn() };
        });
      }
    },
  };
  return {
    react,
    render(fn) {
      cursor = 0;
      const result = fn();
      pending.splice(0).forEach(effect => effect());
      return result;
    },
    dispose() { slots.forEach(slot => slot?.cleanup?.()); },
  };
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('IST date rolls at 18:30 UTC, including the six-day horizon', () => {
  assert.equal(contract.istDate(0, Date.parse('2026-11-29T18:29:59Z')), '2026-11-29');
  const midnight = Date.parse('2026-11-29T18:30:00Z');
  assert.equal(contract.istDate(0, midnight), '2026-11-30');
  assert.equal(contract.istDate(1, midnight), '2026-12-01');
  assert.equal(contract.istDate(6, midnight), '2026-12-06');
  assert.equal(contract.calendarKey(contract.calendarDate('2026-12-06')), '2026-12-06');
});

test('schedule renders service starts in IST, disables zero-count slots, and leaves selection empty', () => {
  const primitive = tag => function Primitive({ children, disabled }) { return React.createElement(tag, { disabled }, children); };
  const ScheduleSelector = loadMocked('../src/components/booking/ScheduleSelector.tsx', {
    'react-native': {
      View: primitive('div'), StyleSheet: { create: value => value },
      TouchableOpacity: primitive('button'), ActivityIndicator: primitive('p'),
    },
    '@expo/vector-icons': { Ionicons: primitive('span') },
    '@/src/components/ui/AppText': primitive('span'),
    '@/src/theme/useTheme': { useTheme: () => ({ theme: { colors: { primary: '#123456' }, radius: {} } }) },
    '@/src/api/client': {},
    '@/src/features/homeHelper/contract': contract,
  }).default;
  const slots = [{ serviceStartsAt: start, availableCount: 0 }, { serviceStartsAt: '2026-11-30T04:00:00Z', availableCount: 2 }];
  const html = renderToStaticMarkup(React.createElement(ScheduleSelector, {
    homeHelper: { date: query.date, slots, state: 'ready', canCheck: true, select: assert.fail, refresh() {} },
  }));
  assert.match(html, /<button disabled=""><span>9:00\s*am/i);
  assert.match(html, /<button><span>9:30\s*am/i);
  assert.equal(contract.selectedAvailableSlot(slots, start), undefined);
  assert.equal(contract.selectedAvailableSlot(slots), undefined);
});

test('only the explicit disabled response permits legacy fallback', () => {
  assert.equal(contract.disabledResponse(failure(404, 'Home Helper capacity is disabled')), true);
  for (const error of [new Error('timeout'), failure(401, ''), failure(500, ''), failure(404, 'Home Helper package not found')]) {
    assert.equal(contract.disabledResponse(error), false);
  }
  assert.equal(contract.isHomeHelperPackage('Cleaning Team', 60), false);
  assert.equal(contract.isHomeHelperPackage('Home Helper 90', 90), false);
  assert.equal(contract.isHomeHelperPackage('Home Helper 120', 120), true);
});

test('availability serializes requests and discards a stale package, date and address response', async () => {
  const runtime = hooks();
  const requests = [];
  let resolveFirst;
  let fail = false;
  const api = {
    post: async (_url, body) => ({ data: { success: true, detectedRegion: body.coordinates[0] === 78 ? 'Trichy' : 'Chennai' } }),
    get: async (_url, { params }) => {
      requests.push(params);
      if (requests.length === 1) await new Promise(resolve => { resolveFirst = resolve; });
      if (fail) throw new Error('Network error');
      return { data: { success: true, data: { ...params, durationMinutes: params.serviceCategoryId === 'pkg-60' ? 60 : 120,
        employeeCount: 1, timezone: 'Asia/Kolkata', slots: [{ serviceStartsAt: params.date + 'T03:30:00Z', availableCount: 1 }] } } };
    },
  };
  const { useHomeHelperAvailability } = loadMocked(feature + 'useAvailability', {
    react: runtime.react, 'react-native': {}, '@react-navigation/native': {}, '@/src/api/client': { api },
  });
  const render = (id, day, longitude) => runtime.render(() => useHomeHelperAvailability(
    true, id, '', Boolean(day), day, String(longitude), 'Service address', longitude, 11,
  ));
  try {
    render('pkg-60', undefined, 78);
    await tick();
    const desiredDate = contract.istDate(2);
    assert.equal(render('pkg-120', desiredDate, 80).state, 'loading');
    await tick();
    assert.equal(requests.length, 1);
    resolveFirst();
    await tick();
    assert.deepEqual(requests[1], { serviceCategoryId: 'pkg-120', date: desiredDate, mode: 'scheduled', region: 'chennai' });
    const latest = render('pkg-120', desiredDate, 80);
    assert.equal(latest.slots[0].serviceStartsAt, desiredDate + 'T03:30:00Z');
    fail = true;
    latest.refresh();
    render('pkg-120', desiredDate, 80);
    await tick();
    const offline = render('pkg-120', desiredDate, 80);
    assert.equal(offline.state, 'error');
    assert.equal(offline.slots, undefined);
  } finally {
    runtime.dispose();
  }
});

test('immutable checkout uses exact start and the same key after timeout, restart and a different selection', async () => {
  const { disk, transport } = backend();
  const requests = [];
  transport.reserve = async (attempt, retry) => {
    assert.equal(JSON.parse(disk.attempt).key, attempt.key);
    requests.push([attempt, retry]);
    if (!retry) throw new Error('Timed out after commit');
    return 'booking-1';
  };
  await assert.rejects(reserveCheckout(transport, () => 'initial-key', selection), /Timed out/);
  const changed = { ...selection, request: { ...selection.request, scheduleDateTime: 'different start' } };
  const recovered = await reserveCheckout({ ...transport }, assert.fail, changed);
  assert.equal(recovered.bookingId, 'booking-1');
  assert.deepEqual(requests[0][0], requests[1][0]);
  assert.equal(recovered.request.scheduleDateTime, start);
  assert.equal(recovered.request.serviceStartsAt, undefined);
  const instant = checkoutRequest({ address: 'Trichy' }, 'instant', start, 'Home Helper 60');
  assert.equal(instant.serviceStartsAt, start);
  assert.equal(instant.scheduleDateTime, undefined);
  assert.notEqual(attemptStorageKey('owner-1'), attemptStorageKey('owner-2'));
});

test('explicit stale slot conflict releases the failed attempt, other 409s preserve it', async () => {
  const { disk, transport } = backend();
  transport.reserve = async () => { throw failure(409, 'No available Home Helper capacity'); };
  await assert.rejects(reserveCheckout(transport, () => 'stale-key', selection));
  assert.equal(disk.attempt, undefined);
  transport.reserve = async () => { throw failure(409, 'Booking key already used'); };
  await assert.rejects(reserveCheckout(transport, () => 'other-key', selection));
  assert.equal(JSON.parse(disk.attempt).key, 'other-key');
});

test('Razorpay messages bind to the order and require backend verification', async () => {
  const callback = JSON.stringify({ success: true, razorpay_order_id: 'order_a1', razorpay_payment_id: 'pay_b1', razorpay_signature: 'a'.repeat(64) });
  assert.deepEqual(contract.readPaymentMessage(callback, 'order_a1'), evidence);
  assert.equal(contract.readPaymentMessage(callback, 'order_another'), undefined);
  assert.equal(contract.readPaymentMessage('{invalid', 'order_a1'), undefined);
  assert.equal(contract.readPaymentMessage('{"success":false,"reason":"dismissed"}', 'order_a1'), 'dismissed');
  const attempt = { ...selection, key: 'key', bookingId: 'booking-1', evidence };
  let captured = false;
  const { transport } = backend({
    details: async () => captured ? booked('CONFIRMED', { fulfillmentState: 'PENDING' }) : booked('ORDERED'),
    verify: async (id, proof) => {
      assert.equal(id, 'booking-1');
      assert.deepEqual(proof, evidence);
      throw new Error('Connection lost');
    },
  });
  assert.equal((await reconcileCheckout(transport, attempt)).capacityCheckout.paymentState, 'ORDERED');
  captured = true;
  const result = await reconcileCheckout(transport, attempt);
  assert.equal(result.totalPrice, 249);
  assert.match(contract.checkoutStatus(result.capacityCheckout), /Payment confirmed.*assignment pending/);
});

test('double taps reserve and launch once, recovery never launches, and duplicate evidence verifies once', async () => {
  const runtime = hooks();
  let reserveCount = 0;
  let orderCount = 0;
  let verifyCount = 0;
  let cancelCount = 0;
  let paymentState = 'READY';
  const { transport } = backend({
    reserve: async () => { reserveCount++; return 'booking-1'; },
    details: async () => booked(paymentState),
    verify: async () => { verifyCount++; paymentState = 'CONFIRMED'; },
  });
  const { useHomeHelperCheckout } = loadMocked(feature + 'useCheckout', {
    react: runtime.react,
    './api': {
      checkoutTransport: () => transport,
      createOrder: async () => { orderCount++; paymentState = 'ORDERED'; return { orderId: 'order_a1' }; },
      cancelCheckout: async () => { cancelCount++; },
    },
  });
  const checkout = runtime.render(() => useHomeHelperCheckout('owner', 'token', false, () => {}));
  const responses = await Promise.all([checkout.run('start', selection), checkout.run('start', selection)]);
  assert.equal(responses.filter(Boolean).length, 1);
  assert.equal(reserveCount, 1);
  assert.equal(orderCount, 1);
  await checkout.run('recover');
  assert.equal(orderCount, 1);
  assert.equal(cancelCount, 0);
  await Promise.all([checkout.run('verify', undefined, evidence), checkout.run('verify', undefined, evidence)]);
  assert.equal(verifyCount, 1);
  assert.equal(paymentState, 'CONFIRMED');
});

test('cancellation and refund stay unresolved until backend terminal status', () => {
  const requested = status('ORDER_UNCERTAIN', { cancellationState: 'REQUESTED' });
  assert.match(contract.checkoutStatus(requested), /Cancellation requested/);
  assert.equal(contract.canPay(requested), false);
  assert.equal(contract.isResolved(requested), false);
  const pendingRefund = status('CONFIRMED', { cancellationState: 'CANCELLED', refundState: 'PENDING' });
  assert.equal(contract.checkoutStatus(pendingRefund), 'Refund pending');
  assert.equal(contract.isResolved(pendingRefund), false);
  assert.equal(contract.checkoutStatus({ ...pendingRefund, refundState: 'PROCESSED' }), 'Refund processed');
  assert.equal(contract.isResolved({ ...pendingRefund, refundState: 'PROCESSED' }), true);
  assert.equal(contract.isResolved(status('CAPTURED_UNALLOCATED')), false);
});

test('transport sends the documented stable header, routes, exact amount and checkout fields', async () => {
  const calls = [];
  const bookingId = '65a000000000000000000002';
  let details;
  const persisted = new Map();
  const api = {
    get: async () => {
      if (!details) throw new Error('Offline');
      return { data: { success: true, booking: { _id: bookingId, ...details } } };
    },
    post: async (path, body, config) => {
      calls.push({ path, body, config });
      return { data: path.includes('/createorder/')
        ? { success: true, orderId: 'order_a1', keyId: 'rzp_test_A1', amount: 24917, currency: 'INR' }
        : { success: true, bookingId } };
    },
  };
  const { checkoutTransport, createOrder, cancelCheckout, getResumeBookingScreen } = loadMocked(feature + 'api', {
    '@/src/api/client': { api },
    '@/src/api/cart.api': { CartAPI: { getCart: async () => ({
      success: true, cart: { items: [
        { _id: 'a', domainService: { _id: 'home' }, serviceCategoryId: 'pkg-60', quantity: 1 },
        { _id: 'b', domainService: { _id: 'other' }, serviceCategoryId: 'other-pkg', quantity: 2 },
      ] },
    }) } },
    '@react-native-async-storage/async-storage': {
      getItem: async key => persisted.get(key),
      setItem: async (key, value) => persisted.set(key, value),
      removeItem: async key => persisted.delete(key),
    },
    './useAvailability': { fetchAvailability: async () => [] },
  });
  const session = checkoutTransport('one', 'token-one');
  const first = await reserveCheckout(session, () => 'stable', selection);
  assert.equal(first.bookingId, bookingId);
  assert.deepEqual(calls[0].body, selection.request);
  assert.equal(calls[0].path, '/booking/schedule');
  assert.equal(calls[0].config.headers['Idempotency-Key'], 'stable');
  assert.equal(calls[0].config.headers.Authorization, 'Bearer token-one');

  const cart = checkoutTransport('two', 'token-two');
  await reserveCheckout(cart, () => 'separate', {
    query: { ...query, mode: 'instant' },
    request: checkoutRequest({ address: selection.request.address }, 'instant', start, undefined, 'home'),
    cartLineId: 'a',
  });
  assert.equal(calls[1].path, '/booking/auto-assign');
  assert.equal(calls[1].body.domainServiceId, 'home');
  assert.equal(calls[1].body.serviceCategoryName, undefined);
  assert.equal(calls[1].body.serviceStartsAt, start);

  assert.equal((await createOrder(bookingId, 'token-one')).amount, 24917);
  assert.deepEqual(calls[2].body, { paymentType: 'FULL' });
  await session.verify(bookingId, evidence);
  assert.deepEqual(calls[3].body, { bookingId, paymentMethod: 'RAZORPAY', ...evidence });
  await cancelCheckout(bookingId, 'token-one', 'Plans changed');
  assert.equal(calls[4].path, '/booking/cancel/' + bookingId);
  assert.deepEqual(calls[4].body, { reason: 'Plans changed' });
  assert.equal(await getResumeBookingScreen(bookingId), 'BookingDetails');
  details = { capacityCheckout: status('CONFIRMED', { fulfillmentState: 'PENDING' }) };
  assert.equal(await getResumeBookingScreen(bookingId), 'BookingDetails');
  details = { status: 'searching' };
  assert.equal(await getResumeBookingScreen(bookingId), 'Searching');
});

test('a disabled V2 response preserves the attempt and restart replays the same marked POST', async () => {
  const calls = [];
  const persisted = new Map();
  const bookingId = '65a000000000000000000002';
  const disabled = { response: { status: 409, data: { code: 'V2_CHECKOUT_DISABLED' } } };
  assert.equal(contract.v2CheckoutDisabled(disabled), true);
  assert.equal(contract.disabledResponse(disabled), false);
  const { checkoutTransport } = loadMocked(feature + 'api', {
    '@/src/api/client': { api: {
      get: assert.fail,
      post: async (path, body, config) => {
        calls.push([path, body, config.headers['Idempotency-Key']]);
        if (calls.length === 1) throw disabled;
        return { data: { success: true, bookingId } };
      },
    } },
    '@/src/api/cart.api': {},
    '@react-native-async-storage/async-storage': {
      getItem: async key => persisted.get(key),
      setItem: async (key, value) => persisted.set(key, value),
      removeItem: assert.fail,
    },
    './useAvailability': { fetchAvailability: assert.fail },
  });
  const original = checkoutTransport('owner', 'token');
  await assert.rejects(reserveCheckout(original, () => 'still-saved', selection), error => error === disabled);
  assert.deepEqual(await original.read(), { ...selection, key: 'still-saved' });
  assert.equal(calls.length, 1);
  const restarted = checkoutTransport('owner', 'token');
  const attempt = await reserveCheckout(restarted, assert.fail);
  assert.equal(attempt.bookingId, bookingId);
  assert.deepEqual(calls, [
    ['/booking/schedule', selection.request, 'still-saved'],
    ['/booking/schedule', selection.request, 'still-saved'],
  ]);
  await reserveCheckout(restarted, assert.fail);
  assert.equal(calls.length, 2);
});

test('disabled V2 checkout shows a recovery message and keeps only one attempt', async () => {
  const runtime = hooks();
  const { disk, transport } = backend({
    reserve: async () => { throw { response: { status: 409, data: { code: 'V2_CHECKOUT_DISABLED' } } }; },
  });
  const { useHomeHelperCheckout } = loadMocked(feature + 'useCheckout', {
    react: runtime.react, './api': { checkoutTransport: () => transport, createOrder: assert.fail },
  });
  const refresh = assert.fail;
  const render = () => runtime.render(() => useHomeHelperCheckout('owner', 'token', false, refresh));
  try {
    await render().run('start', selection);
    const first = render();
    assert.match(first.error, /temporarily unavailable.*attempt is saved/i);
    const original = disk.attempt;
    await first.run('recover');
    assert.equal(disk.attempt, original);
    assert.equal(render().attempt.key, JSON.parse(original).key);
  } finally {
    runtime.dispose();
  }
});

test('checkout renders persisted service times and paise before and after capture despite local price changes', () => {
  const plain = tag => function Plain({ children }) { return React.createElement(tag, null, children); };
  const { CheckoutPanel } = loadMocked(feature + 'CheckoutPanel', {
    'react-native': { View: plain('div'), ActivityIndicator: plain('span'), TouchableOpacity: plain('button') },
    '@/src/components/ui/AppText': plain('span'),
    '@/src/theme/useTheme': { useTheme: () => ({ theme: { colors: {}, radius: {} } }) },
  });
  const terms = {
    serviceStartsAt: '2026-11-30T18:00:00Z', serviceEndsAt: '2026-11-30T19:00:00Z',
    expectedAmountPaise: 60917, currency: 'INR',
  };
  for (const paymentState of ['READY', 'CONFIRMED']) {
    const html = renderToStaticMarkup(React.createElement(CheckoutPanel, {
      attempt: { ...selection, key: 'saved', orderAmountPaise: 12000 },
      booking: { ...booked(paymentState, terms), totalPrice: 999, advanceAmount: 999 },
    }));
    assert.match(html, /Service starts 30 Nov.*11:30\s*pm IST/i);
    assert.match(html, /Service ends 1 Dec.*12:30\s*am IST/i);
    assert.match(html, /Payment total \u20b9609\.17/);
    assert.doesNotMatch(html, /999\.00|120\.00/);
  }
  assert.deepEqual(contract.checkoutTerms(status('READY', { serviceStartsAt: 'invalid', currency: 'USD', expectedAmountPaise: 500 })),
    { start: undefined, end: undefined, amount: undefined });
});
