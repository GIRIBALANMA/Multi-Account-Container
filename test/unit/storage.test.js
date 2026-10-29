// test/unit/storage.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeStorage } from '../../src/core/storage.js';
import { AcError } from '../../src/core/errors.js';

function createFakeStorageArea() {
  const store = new Map();
  return {
    get(keys, cb) {
      const out = {};
      if (keys === null || keys === undefined) {
        for (const [k, v] of store) out[k] = v;
      } else if (typeof keys === 'string') {
        if (store.has(keys)) out[keys] = store.get(keys);
      } else if (Array.isArray(keys)) {
        for (const k of keys) {
          if (store.has(k)) out[k] = store.get(k);
        }
      } else if (typeof keys === 'object') {
        for (const [k, def] of Object.entries(keys)) {
          out[k] = store.has(k) ? store.get(k) : def;
        }
      }
      if (typeof cb === 'function') {
        cb(out);
        return;
      }
      return Promise.resolve(out);
    },
    set(obj, cb) {
      for (const [k, v] of Object.entries(obj)) {
        store.set(k, v);
      }
      if (typeof cb === 'function') {
        cb();
        return;
      }
      return Promise.resolve();
    },
    _raw: store,
  };
}

test('errors: AcError has code and message and name', () => {
  const err = new AcError('BAD_REQUEST', 'Invalid param');
  assert.equal(err.name, 'AcError');
  assert.equal(err.code, 'BAD_REQUEST');
  assert.equal(err.message, 'Invalid param');
  assert.ok(err instanceof Error);
});

test('storage: callback-based fake API round trip', async () => {
  const fakeApi = {
    storage: {
      local: createFakeStorageArea(),
      session: createFakeStorageArea(),
    },
  };

  const storage = makeStorage(fakeApi);

  await storage.setLocal({ 'ac.schema': 1, 'ac.containers': [{ id: 'c_1' }] });
  const localRes = await storage.getLocal(['ac.schema', 'ac.containers', 'nonexistent']);
  assert.equal(localRes['ac.schema'], 1);
  assert.deepEqual(localRes['ac.containers'], [{ id: 'c_1' }]);
  assert.equal(localRes.nonexistent, undefined);

  await storage.setSession({ 'ac.ready': true });
  const sessionRes = await storage.getSession('ac.ready');
  assert.equal(sessionRes['ac.ready'], true);
});

test('storage: promise-based fake API round trip', async () => {
  const localStore = {};
  const sessionStore = {};
  const fakePromiseApi = {
    storage: {
      local: {
        async get(keys) {
          if (typeof keys === 'string') return { [keys]: localStore[keys] };
          return { ...localStore };
        },
        async set(obj) {
          Object.assign(localStore, obj);
        },
      },
      session: {
        async get(keys) {
          if (typeof keys === 'string') return { [keys]: sessionStore[keys] };
          return { ...sessionStore };
        },
        async set(obj) {
          Object.assign(sessionStore, obj);
        },
      },
    },
  };

  const storage = makeStorage(fakePromiseApi);

  await storage.setLocal({ 'ac.settings': { strictCache: true } });
  const res = await storage.getLocal('ac.settings');
  assert.deepEqual(res['ac.settings'], { strictCache: true });

  await storage.setSession({ 'ac.tabMap': { 10: 'c_123' } });
  const sRes = await storage.getSession('ac.tabMap');
  assert.deepEqual(sRes['ac.tabMap'], { 10: 'c_123' });
});

