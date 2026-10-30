// test/unit/observe.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeObserver } from '../../src/adapters/chromium/observe.js';
import { CookieJar } from '../../src/adapters/chromium/cookiejar.js';

function createMockStorage() {
  const session = {};
  const local = {};
  return {
    async getSession(keys) {
      if (typeof keys === 'string') return { [keys]: session[keys] };
      const out = {};
      for (const k of keys) out[k] = session[k];
      return out;
    },
    async setSession(obj) {
      Object.assign(session, obj);
    },
    async getLocal(keys) {
      if (typeof keys === 'string') return { [keys]: local[keys] };
      const out = {};
      for (const k of Array.isArray(keys) ? keys : [keys]) out[k] = local[k];
      return out;
    },
    async setLocal(obj) {
      Object.assign(local, obj);
    },
    _session: session,
    _local: local,
  };
}

test('observer: ignores tabId < 0 (background / worker requests)', async () => {
  let refreshed = false;
  const observer = makeObserver({}, {
    tabmap: { async get() { return 'c_work'; } },
    jars: { async get() { return new CookieJar(); }, save() {}, addOrigin() {} },
    rules: { async refreshContainer() { refreshed = true; }, async refreshTab() {} },
    storage: createMockStorage(),
  });

  await observer.onHeadersReceived({
    tabId: -1,
    url: 'https://example.com/api',
    responseHeaders: [{ name: 'Set-Cookie', value: 'sid=1; Path=/' }],
  });
  assert.equal(refreshed, false);
});

test('observer: ignores unbound tabs', async () => {
  let refreshed = false;
  const observer = makeObserver({}, {
    tabmap: { async get() { return null; } },
    jars: { async get() { return new CookieJar(); }, save() {}, addOrigin() {} },
    rules: { async refreshContainer() { refreshed = true; }, async refreshTab() {} },
    storage: createMockStorage(),
  });

  await observer.onHeadersReceived({
    tabId: 5,
    url: 'https://example.com/api',
    responseHeaders: [{ name: 'Set-Cookie', value: 'sid=1; Path=/' }],
  });
  assert.equal(refreshed, false);
});

test('observer: handles multiple Set-Cookie headers with mixed case and triggers refreshContainer ONCE', async () => {
  const jar = new CookieJar();
  let saveCalls = 0;
  let refreshCalls = 0;
  let addedOrigin = null;

  const observer = makeObserver({}, {
    tabmap: { async get(id) { return id === 10 ? 'c_work' : null; } },
    jars: {
      async get() { return jar; },
      save() { saveCalls++; },
      addOrigin(cid, origin) { addedOrigin = origin; },
    },
    rules: {
      async refreshContainer() { refreshCalls++; },
      async refreshTab() {},
    },
    storage: createMockStorage(),
  });

  await observer.onHeadersReceived({
    tabId: 10,
    url: 'https://app.example.com/login',
    responseHeaders: [
      { name: 'SET-COOKIE', value: 'sid=secret123; Path=/; HttpOnly' },
      { name: 'Set-Cookie', value: 'csrf=token456; Path=/' },
      { name: 'set-cookie', value: 'theme=dark; Path=/' },
      { name: 'Content-Type', value: 'text/html' },
    ],
  });

  assert.equal(saveCalls, 1);
  assert.equal(refreshCalls, 1);
  assert.equal(addedOrigin, 'https://app.example.com');
  assert.equal(jar.headerFor('https://app.example.com/'), 'sid=secret123; csrf=token456; theme=dark');
});

test('observer: onBeforeRequest records new host and calls refreshTab', async () => {
  const storage = createMockStorage();
  let refreshedTabId = null;

  const observer = makeObserver({}, {
    tabmap: { async get(id) { return id === 15 ? 'c_pers' : null; } },
    jars: { async get() { return new CookieJar(); } },
    rules: {
      async refreshTab(id) { refreshedTabId = id; },
      async refreshContainer() {},
    },
    storage,
  });

  await observer.onBeforeRequest({
    tabId: 15,
    url: 'https://newsite.org/page',
  });

  assert.equal(refreshedTabId, 15);
  const known = storage._local['ac.knownHosts'];
  assert.deepEqual(known.c_pers, ['newsite.org']);

  // Second request to same host does not duplicate or re-trigger refresh
  refreshedTabId = null;
  await observer.onBeforeRequest({
    tabId: 15,
    url: 'https://newsite.org/another-page',
  });
  assert.equal(refreshedTabId, null);
});

