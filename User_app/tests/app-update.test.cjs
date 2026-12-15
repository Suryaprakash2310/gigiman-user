const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const { resolveEnvironment } = require('../src/config/environment');

require.extensions['.ts'] = (module, filename) => {
  const source = fs.readFileSync(filename, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  module._compile(outputText, filename);
};
const { createUpdateMonitor, isNewBookingRequest, needsUpdate, parsePolicy, watchPolicyLifecycle } =
  require('../src/features/appUpdate/policy');

const release = {
  api: 'https://api.example.com/api/',
  socket: 'https://realtime.example.com/',
  mapbox: 'pk.test-payload.test-signature',
};
const play = 'https://play.google.com/store/apps/details?id=com.suryaprakash23.gigiuser';
const android = {
  application: 'customer', platform: 'android', forceUpdate: true,
  minVersion: null, minBuild: '28', latestVersion: '1.1.0', storeUrl: play,
};
const ios = {
  ...android, platform: 'ios', minVersion: '1.1.0', minBuild: '4.2.1',
  storeUrl: 'https://apps.apple.com/app/id123456789',
};

test('release requires public HTTPS API and socket endpoints and a public Mapbox token', () => {
  assert.deepEqual(resolveEnvironment(release, false), {
    api: 'https://api.example.com/api', socket: 'https://realtime.example.com', mapbox: release.mapbox,
  });
  for (const [key, value] of [
    ['api', 'http://api.example.com/api'], ['api', 'https://10.0.2.2/api'],
    ['api', 'https://localhost/api'], ['api', 'https://[::1]/api'], ['api', 'https://api.internal/api'],
    ['api', 'https://api.example.com'], ['api', 'https://api.example.com/api?token=unsafe'],
    ['socket', 'https://realtime.example.com/api'], ['socket', 'https://user@realtime.example.com'],
    ['mapbox', 'sk.test.secret'],
  ]) assert.throws(() => resolveEnvironment({ ...release, [key]: value }, false));
});

test('reports every missing release variable and supports emulator and LAN development', () => {
  assert.throws(() => resolveEnvironment({}, false), /EXPO_PUBLIC_API_BASE_URL.*EXPO_PUBLIC_SOCKET_URL.*EXPO_PUBLIC_MAPBOX_TOKEN/);
  assert.equal(resolveEnvironment({}, true).api, 'http://127.0.0.1:5000/api');
  assert.deepEqual(resolveEnvironment({ api: 'http://10.0.2.2:5000/api' }, true),
    { api: 'http://10.0.2.2:5000/api', socket: 'http://10.0.2.2:5000', mapbox: '' });
  assert.equal(resolveEnvironment({ api: 'http://192.168.1.11:5000/api', socket: 'http://192.168.1.11:4000' }, true)
    .socket, 'http://192.168.1.11:4000');
});

test('uses Android version codes and compares iOS builds component by component', () => {
  assert.deepEqual(['27', '28', '29'].map(build => needsUpdate(android, { version: '9.0.0', build })),
    [true, false, false]);
  assert.deepEqual([
    ['1.0.1', '999'], ['1.1.0', '4.2'], ['1.1.0', '4.2.1'], ['1.1.0', '4.10'], ['1.2.0', '1'],
  ].map(([version, build]) => needsUpdate(ios, { version, build })), [true, true, false, false, false]);
  assert.equal(needsUpdate({ ...ios, forceUpdate: false }, { version: '1.0.1', build: '3' }), false);
});

test('rejects malformed policies and unchecked store destinations', () => {
  for (const malformed of [
    null, { ...android, forceUpdate: 'true' }, { ...android, minBuild: '2e1' }, { ...android, storeUrl: null },
    { ...android, storeUrl: 'https://play.google.com/store/apps/details?id=other.app' },
    { ...android, storeUrl: 'https://play.google.com.example.com/store/apps/details' }, ios,
  ]) assert.equal(parsePolicy(malformed, 'android'), undefined);
  assert.deepEqual(parsePolicy(android, 'android'), android);
  assert.deepEqual(parsePolicy(ios, 'ios'), ios);
});

test('startup and foreground or store return refresh once per transition and dedupe in-flight checks', async () => {
  let calls = 0;
  let policy = android;
  let listener;
  const monitor = createUpdateMonitor('android', { version: '1.0.1', build: '27' }, async () => {
    calls++;
    return policy;
  });
  const dispose = watchPolicyLifecycle(monitor.refresh, callback => {
    listener = callback;
    return () => { listener = undefined; };
  }, 'active');
  assert.equal(monitor.refresh(), monitor.refresh());
  await monitor.refresh();
  assert.equal(calls, 1);
  assert.equal(monitor.getSnapshot().required, true);
  monitor.dismiss();
  listener('active');
  assert.equal(calls, 1);
  listener('background');
  listener('active');
  await monitor.refresh();
  assert.equal(calls, 2);
  assert.equal(monitor.getSnapshot().visible, false);
  assert.equal(monitor.blockNewBooking(), true);
  policy = { ...android, forceUpdate: false };
  listener('inactive');
  listener('active');
  await monitor.refresh();
  assert.equal(calls, 3);
  assert.equal(monitor.blockNewBooking(), false);
  dispose();
  assert.equal(listener, undefined);
});

test('an outage or malformed response cannot infer a mandatory update or erase a verified requirement', async () => {
  let response;
  const monitor = createUpdateMonitor('android', { version: '1.0.1', build: '27' }, async () => {
    if (!response) throw new Error('Offline');
    return response;
  });
  await monitor.refresh();
  assert.equal(monitor.blockNewBooking(), false);
  assert.equal(monitor.getSnapshot().unavailable, true);
  response = { ...android, minBuild: 'invalid' };
  await monitor.refresh();
  assert.equal(monitor.blockNewBooking(), false);
  monitor.applyRejection(android);
  monitor.dismiss();
  monitor.applyRejection(android);
  assert.equal(monitor.getSnapshot().visible, false);
  await monitor.refresh();
  assert.equal(monitor.getSnapshot().required, true);
  assert.equal(monitor.getSnapshot().unavailable, true);
});

test('new booking guard leaves idempotent checkout and existing payment and booking requests available', () => {
  for (const path of ['/booking/auto-assign', '/booking/schedule', '/booking/domain/visit/abc', '/recurring']) {
    assert.equal(isNewBookingRequest('post', path), true);
  }
  assert.equal(isNewBookingRequest('post', '/booking/auto-assign', 'saved-idempotency-key'), false);
  assert.equal(isNewBookingRequest('get', '/booking/abc'), false);
  for (const path of [
    '/booking/createorder/abc', '/booking/payment/success', '/booking/razorpay-webhook',
    '/booking/cancel/abc', '/recurring/abc/initiate-payment', '/recurring/abc/verify-payment',
  ]) assert.equal(isNewBookingRequest('post', path), false);
});
