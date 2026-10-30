// test/unit/rules.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRules } from '../../src/adapters/chromium/rules.js';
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

function createFakeDnrApi() {
  const updateCalls = [];
  const activeRules = [];
  return {
    declarativeNetRequest: {
      async updateSessionRules(payload) {
        updateCalls.push({ ...payload });
        if (payload.removeRuleIds) {
          for (const id of payload.removeRuleIds) {
            const idx = activeRules.findIndex((r) => r.id === id);
            if (idx !== -1) activeRules.splice(idx, 1);
          }
        }
        if (payload.addRules) {
          activeRules.push(...payload.addRules);
        }
      },
      async getSessionRules() {
        return [...activeRules];
      },
    },
    getCalls: () => updateCalls,
    getActiveRules: () => activeRules,
  };
}

test('rules: refreshTab issues ONE updateSessionRules with atomic replacement', async () => {
  const storage = createMockStorage();
  const api = createFakeDnrApi();

  const jar = new CookieJar();
  jar.storeFromHeader('sid=alice; Path=/', 'https://app.example.com');

  const tabmap = {
    async get(tid) {
      return tid === 10 ? 'c_work' : null;
    },
    async tabsOf(cid) {
      return cid === 'c_work' ? [10] : [];
    },
  };

  const jars = {
    async get(cid) {
      return cid === 'c_work' ? jar : new CookieJar();
    },
  };

  const rules = makeRules(api, storage, tabmap, jars);

  // 1. Initial refreshTab
  await rules.refreshTab(10);
  assert.equal(api.getCalls().length, 1);
  const call1 = api.getCalls()[0];
  assert.deepEqual(call1.removeRuleIds, []);
  assert.ok(call1.addRules.length >= 2); // base rule + host rule
  const initialRuleIds = call1.addRules.map((r) => r.id);

  // 2. Second refreshTab updates cookies and atomically removes old rule IDs
  jar.storeFromHeader('sid=alice_v2; Path=/', 'https://app.example.com');
  await rules.refreshTab(10);
  assert.equal(api.getCalls().length, 2);
  const call2 = api.getCalls()[1];
  assert.deepEqual(call2.removeRuleIds, initialRuleIds);
  assert.ok(call2.addRules.every((r) => !initialRuleIds.includes(r.id)));
});

test('rules: rule IDs never collide across different tabs', async () => {
  const storage = createMockStorage();
  const api = createFakeDnrApi();

  const tabmap = {
    async get(tid) {
      return tid === 1 ? 'c_1' : 'c_2';
    },
    async tabsOf() {
      return [1, 2];
    },
  };

  const jars = {
    async get() {
      const j = new CookieJar();
      j.storeFromHeader('x=1; Path=/', 'https://site.com');
      return j;
    },
  };

  const rules = makeRules(api, storage, tabmap, jars);

  await rules.refreshTab(1);
  await rules.refreshTab(2);

  const active = api.getActiveRules();
  const ids = active.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length, 'Every installed rule must have a unique ID');
});

test('rules: calls for the same tab are serialized sequentially', async () => {
  const storage = createMockStorage();
  const api = createFakeDnrApi();

  let step = 0;
  const executionOrder = [];

  const tabmap = {
    async get() {
      return 'c_work';
    },
    async tabsOf() {
      return [10];
    },
  };

  const jars = {
    async get() {
      const current = ++step;
      const j = new CookieJar();
      j.storeFromHeader(`call=${current}; Path=/`, 'https://site.com');
      return j;
    },
  };

  const rules = makeRules(api, storage, tabmap, jars);

  // Issue 3 simultaneous calls
  await Promise.all([
    rules.refreshTab(10),
    rules.refreshTab(10),
    rules.refreshTab(10),
  ]);

  const calls = api.getCalls();
  assert.equal(calls.length, 3);
  // Assert rule IDs were cleaned up in sequential order
  assert.deepEqual(calls[1].removeRuleIds, calls[0].addRules.map((r) => r.id));
  assert.deepEqual(calls[2].removeRuleIds, calls[1].addRules.map((r) => r.id));
});

test('rules: removeTab cleans up rules from DNR and storage', async () => {
  const storage = createMockStorage();
  const api = createFakeDnrApi();

  const tabmap = {
    async get(tid) {
      return tid === 7 ? 'c_temp' : null;
    },
    async tabsOf() {
      return [7];
    },
  };

  const jars = {
    async get() {
      const j = new CookieJar();
      j.storeFromHeader('token=secret; Path=/', 'https://bank.com');
      return j;
    },
  };

  const rules = makeRules(api, storage, tabmap, jars);

  await rules.refreshTab(7);
  assert.ok(api.getActiveRules().length > 0);

  await rules.removeTab(7);
  assert.equal(api.getActiveRules().length, 0);

  const savedRules = storage._session['ac.tabRules'];
  assert.equal(savedRules['7'], undefined);
});

test('rules: removeAll clears all rules and resets rule sequence', async () => {
  const storage = createMockStorage();
  const api = createFakeDnrApi();

  const tabmap = {
    async get() {
      return 'c_all';
    },
    async tabsOf() {
      return [1, 2];
    },
  };

  const jars = {
    async get() {
      return new CookieJar();
    },
  };

  const rules = makeRules(api, storage, tabmap, jars);

  await rules.refreshTab(1);
  await rules.refreshTab(2);
  assert.ok(api.getActiveRules().length > 0);

  await rules.removeAll();
  assert.equal(api.getActiveRules().length, 0);
  assert.equal(storage._session['ac.ruleSeq'], 1);
  assert.deepEqual(storage._session['ac.tabRules'], {});
});

