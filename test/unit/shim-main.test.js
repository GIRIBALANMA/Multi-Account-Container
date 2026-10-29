// test/unit/shim-main.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { installShim } from '../../src/page/shim-main.js';

function createFakeWindow() {
  const localStore = new Map();
  const sessionStore = new Map();

  function makeStorage(store) {
    return {
      getItem(k) { return store.has(k) ? store.get(k) : null; },
      setItem(k, v) { store.set(k, String(v)); },
      removeItem(k) { store.delete(k); },
      clear() { store.clear(); },
      key(i) { return Array.from(store.keys())[i] || null; },
      get length() { return store.size; },
      _raw: store,
    };
  }

  const postMessages = [];
  const eventListeners = new Map();

  const fakeWin = {
    postMessage(data, target) {
      postMessages.push({ data, target });
    },
    addEventListener(type, fn) {
      if (!eventListeners.has(type)) eventListeners.set(type, []);
      eventListeners.get(type).push(fn);
    },
    dispatchEvent(event) {
      const fns = eventListeners.get(event.type) || [];
      for (const fn of fns) fn(event);
    },
    localStorage: makeStorage(localStore),
    sessionStorage: makeStorage(sessionStore),
    navigator: {
      serviceWorker: {
        async register() { return { active: true }; },
        async getRegistrations() { return []; },
      },
    },
    Document: { prototype: {} },
    StorageEvent: class {
      constructor(type, init = {}) {
        this.type = type;
        Object.assign(this, init);
      }
    },
  };

  const fakeDoc = {
    cookie: '',
  };
  fakeWin.document = fakeDoc;
  fakeWin.window = fakeWin;

  return { fakeWin, fakeDoc, postMessages, localStore, sessionStore };
}

function runInFakeContext(fn, cfg = {}) {
  const { fakeWin, fakeDoc, postMessages, localStore, sessionStore } = createFakeWindow();
  const context = vm.createContext({
    window: fakeWin,
    document: fakeDoc,
    Document: fakeWin.Document,
    StorageEvent: fakeWin.StorageEvent,
    navigator: fakeWin.navigator,
    console,
  });

  const code = `
    const install = ${installShim.toString()};
    install(${JSON.stringify(cfg)});
  `;
  vm.runInContext(code, context);
  return { fakeWin, fakeDoc, postMessages, localStore, sessionStore, context };
}

test('shim: self-contained function evaluated inside vm context (Section 21.8)', () => {
  const { fakeWin } = runInFakeContext(null, { ns: 'c_vm_test', cookie: 'theme=light', blockServiceWorkers: true });
  assert.ok(fakeWin.__acShim);
  assert.equal(fakeWin.__acShim.ns, 'c_vm_test');
  assert.equal(fakeWin.__acShim.version, 1);
});

test('shim: document.cookie getter/setter and message posting', () => {
  const { fakeWin, fakeDoc, postMessages } = runInFakeContext(null, {
    ns: 'c_cookie_test',
    cookie: 'sid=initial_token; csrf=123',
    bridgeKey: 'key_abc',
  });

  // Getter returns initial cookies
  assert.ok(fakeDoc.cookie.includes('sid=initial_token'));
  assert.ok(fakeDoc.cookie.includes('csrf=123'));

  // Setter updates in-memory cookie and posts message to bridge
  fakeDoc.cookie = 'user=alice; Path=/; Max-Age=3600';
  assert.ok(fakeDoc.cookie.includes('user=alice'));

  const msg = postMessages.find((m) => m.data?.type === 'cookieSet');
  assert.ok(msg);
  assert.equal(msg.data.value, 'user=alice; Path=/; Max-Age=3600');
  assert.equal(msg.data.key, 'key_abc');

  // Deletion by Max-Age=0 removes cookie
  fakeDoc.cookie = 'user=; Path=/; Max-Age=0';
  assert.ok(!fakeDoc.cookie.includes('user='));
});

test('shim: localStorage namespacing and proxy traps (Invariant I3)', () => {
  const { fakeWin: winA, localStore, context: ctxA } = runInFakeContext(null, { ns: 'c_alice' });
  const { fakeWin: winB, context: ctxB } = runInFakeContext(null, { ns: 'c_bob' });

  // Point winB.localStorage to the same underlying physical storage
  const rawStore = winA.localStorage;

  vm.runInContext(`
    window.localStorage.setItem('token', 'alice_secret');
    window.localStorage.user = 'alice';
  `, ctxA);

  assert.equal(localStore.get('__ac_c_alice__token'), 'alice_secret');
  assert.equal(localStore.get('__ac_c_alice__user'), 'alice');

  // Win B cannot read Win A's keys (Invariant I3)
  const valB = vm.runInContext(`window.localStorage.getItem('token')`, ctxB);
  assert.equal(valB, null);

  const keysA = vm.runInContext(`Array.from(Object.keys(window.localStorage)).sort()`, ctxA);
  assert.equal(keysA.length, 2);
  assert.equal(keysA[0], 'token');
  assert.equal(keysA[1], 'user');

  const lenA = vm.runInContext(`window.localStorage.length`, ctxA);
  assert.equal(lenA, 2);

  // Clear on winA removes only winA keys
  vm.runInContext(`window.localStorage.clear()`, ctxA);
  assert.equal(vm.runInContext(`window.localStorage.length`, ctxA), 0);
});

test('shim: service worker registration is blocked when blockServiceWorkers is true', async () => {
  const { fakeWin, context } = runInFakeContext(null, { ns: 'c_sw', blockServiceWorkers: true });

  await assert.rejects(
    () => vm.runInContext(`window.navigator.serviceWorker.register('/sw.js')`, context),
    /Service workers are blocked inside Account Containers/
  );
});
