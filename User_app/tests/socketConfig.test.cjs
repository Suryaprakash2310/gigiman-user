const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');

const repoRoot = path.resolve(__dirname, '..');

function loadSocketWithDevFlag(isDev) {
  let capturedCall = null;
  const source = readFileSync(path.join(repoRoot, 'src/socket/socket.ts'), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  });
  runInNewContext(outputText, {
    exports: {},
    __DEV__: isDev,
    require(id) {
      if (id === 'socket.io-client') {
        return {
          io(url, opts) {
            capturedCall = { url, opts };
            return { url, opts };
          },
        };
      }
      if (id === '../config/env') {
        return { SOCKET_URL: 'https://realtime.example.com' };
      }
      throw new Error(`Unexpected require: ${id}`);
    },
  });
  return capturedCall;
}

function invokeProviderError(isDev, err) {
  const logs = [];
  const handlers = {};
  const fakeSocket = {
    auth: null,
    connected: false,
    connect() {},
    disconnect() {},
    on(event, fn) { handlers[event] = fn; },
    off() {},
  };
  let effectCleanup = null;
  const source = readFileSync(path.join(repoRoot, 'src/socket/SocketProvider.tsx'), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports,
    __DEV__: isDev,
    console: { log: (...args) => logs.push(args) },
    setTimeout,
    clearTimeout,
    require(id) {
      if (id === 'react/jsx-runtime') {
        return { jsx: () => null, jsxs: () => null };
      }
      if (id === 'react') {
        return {
          __esModule: true,
          default: { createElement: () => null },
          createContext: () => ({ Provider: 'Provider' }),
          useContext: () => fakeSocket,
          useEffect: (fn) => { effectCleanup = fn(); },
        };
      }
      if (id === './socket') return { socket: fakeSocket };
      if (id === '@/src/context/AuthContext') return { useAuthContext: () => ({ accessToken: 'test-token' }) };
      throw new Error(`Unexpected require: ${id}`);
    },
  });
  exports.SocketProvider({ children: null });
  handlers.connect_error(err);
  if (typeof effectCleanup === 'function') effectCleanup();
  return logs;
}

test('customer socket uses polling fallback only in development and websocket-only in production', () => {
  assert.deepEqual([...loadSocketWithDevFlag(true).opts.transports], ['polling', 'websocket']);
  assert.deepEqual([...loadSocketWithDevFlag(false).opts.transports], ['websocket']);
});

test('customer SocketProvider suppresses connect_error diagnostic logging in production and omits raw description in dev', () => {
  const prodLogs = invokeProviderError(false, { message: 'xhr poll error', description: 'sensitive-header-blob' });
  assert.equal(prodLogs.length, 0);

  const devLogs = invokeProviderError(true, { message: 'websocket error', description: 'sensitive-header-blob' });
  assert.equal(devLogs.length, 1);
  assert.deepEqual([...devLogs[0]], ['⚠️ Socket error:', 'websocket error']);
});
