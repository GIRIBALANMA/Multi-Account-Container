// test/unit/jars.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeJars } from '../../src/adapters/chromium/jars.js';

function createMockStorage() {
  const store = {};
  let setCalls = 0;
  return {
    async getLocal(keys) {
      if (typeof keys === 'string') return { [keys]: store[keys] };
      const out = {};
      for (const k of keys) out[k] = store[k];
      return out;
    },
    async setLocal(obj) {
      setCalls++;
      Object.assign(store, obj);
    },
    _store: store,
    getSetCalls: () => setCalls,
  };
}

test('jars: get returns clean jar and retains in-memory instances', async () => {
  const storage = createMockStorage();
  const jars = makeJars(storage);

  const jar1 = await jars.get('c_work');
  jar1.storeFromHeader('sid=alice; Path=/', 'https://example.com');
  const jar2 = await jars.get('c_work');

  assert.equal(jar1, jar2);
  assert.equal(jar2.headerFor('https://example.com'), 'sid=alice');
});

test('jars: debounce saves once after multiple rapid save calls', async () => {
  const storage = createMockStorage();
  // 50ms debounce for fast test
  const jars = makeJars(storage, Date.now, 50);

  const jar = await jars.get('c_pers');
  jar.storeFromHeader('sid=bob1; Path=/', 'https://example.com');
  jars.save('c_pers');

  jar.storeFromHeader('sid=bob2; Path=/', 'https://example.com');
  jars.save('c_pers');

  jar.storeFromHeader('sid=bob3; Path=/', 'https://example.com');
  jars.save('c_pers');

  assert.equal(storage.getSetCalls(), 0);

  // Wait for debounce timer to fire
  await new Promise((r) => setTimeout(r, 70));

  assert.equal(storage.getSetCalls(), 1);
  const data = storage._store['ac.jars'];
  assert.ok(data.c_pers);
  assert.equal(data.c_pers.cookies[0].value, 'bob3');
});

test('jars: flushAll awaits immediate persistence without waiting for debounce timer', async () => {
  const storage = createMockStorage();
  const jars = makeJars(storage, Date.now, 1000); // 1s debounce

  const jar = await jars.get('c_quick');
  jar.storeFromHeader('token=xyz; Path=/', 'https://app.com');
  jars.addOrigin('c_quick', 'https://app.com');
  jars.save('c_quick');

  assert.equal(storage.getSetCalls(), 0);

  await jars.flushAll();

  assert.equal(storage.getSetCalls(), 1);
  const persisted = storage._store['ac.jars'];
  assert.equal(persisted.c_quick.cookies[0].value, 'xyz');
  assert.deepEqual(persisted.c_quick.origins, ['https://app.com']);
});

test('jars: clear removes container jar from memory and storage', async () => {
  const storage = createMockStorage();
  const jars = makeJars(storage);

  const jar = await jars.get('c_del');
  jar.storeFromHeader('sid=tobedeleted; Path=/', 'https://example.com');
  await jars.flushAll();

  assert.ok(storage._store['ac.jars'].c_del);

  await jars.clear('c_del');

  assert.equal(storage._store['ac.jars'].c_del, undefined);

  // Getting again creates a fresh empty jar
  const fresh = await jars.get('c_del');
  assert.equal(fresh.headerFor('https://example.com'), '');
});

test('jars: restart round trip returns identical header (I4 data level)', async () => {
  const storage = createMockStorage();

  // Session 1: Store multiple cookies with various attributes
  {
    const jars1 = makeJars(storage);
    const jar = await jars1.get('c_restart');
    jar.storeFromHeader('sid=session1; Path=/; HttpOnly', 'https://app.example.com');
    jar.storeFromHeader('theme=dark; Path=/', 'https://app.example.com');
    jar.storeFromHeader('pref=1; Domain=example.com; Path=/', 'https://app.example.com');
    await jars1.flushAll();
  }

  // Session 2: Fresh instance (simulating restart recovery)
  {
    const jars2 = makeJars(storage);
    const restored = await jars2.get('c_restart');
    const header = restored.headerFor('https://app.example.com');
    assert.equal(header, 'sid=session1; theme=dark; pref=1');
  }
});

