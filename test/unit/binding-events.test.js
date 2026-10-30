// test/unit/binding-events.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupBindingListeners, makeEnsureReady } from '../../src/adapters/chromium/startup.js';
import { titleFor } from '../../src/adapters/chromium/groups.js';

function createMockEventEmitter() {
  const listeners = [];
  return {
    addListener(fn) {
      listeners.push(fn);
    },
    async emit(...args) {
      for (const fn of listeners) {
        await fn(...args);
      }
    },
  };
}

function createMockStorage() {
  const session = {};
  const local = {};
  return {
    async getSession(k) {
      if (typeof k === 'string') return { [k]: session[k] };
      const out = {};
      for (const key of k) out[key] = session[key];
      return out;
    },
    async setSession(obj) {
      Object.assign(session, obj);
    },
    async getLocal(k) {
      if (typeof k === 'string') return { [k]: local[k] };
      const out = {};
      for (const key of Array.isArray(k) ? k : [k]) out[key] = local[key];
      return out;
    },
    async setLocal(obj) {
      Object.assign(local, obj);
    },
    _session: session,
    _local: local,
  };
}

test('T-306: tabs.onUpdated ungroups (groupId -1) -> unbind and remove rules', async () => {
  const onUpdated = createMockEventEmitter();
  const fakeApi = {
    tabs: { onUpdated },
    tabGroups: {},
    runtime: {},
  };

  let unboundTabId = null;
  let removedTabId = null;

  const tabmap = {
    async unbind(id) { unboundTabId = id; },
    async get() { return 'c_work'; },
    async bind() {},
  };
  const rules = {
    async removeTab(id) { removedTabId = id; },
    async refreshTab() {},
  };

  setupBindingListeners(fakeApi, {
    tabmap,
    rules,
    groups: {},
    registry: {},
    jars: { async flushAll() {} },
    ensureReady: async () => {},
  });

  await onUpdated.emit(42, { groupId: -1 });

  assert.equal(unboundTabId, 42);
  assert.equal(removedTabId, 42);
});

test('T-306: tabs.onUpdated moving to container group binds and reloads tab', async () => {
  const onUpdated = createMockEventEmitter();
  let reloadedTabId = null;
  const fakeApi = {
    tabs: {
      onUpdated,
      async reload(id) { reloadedTabId = id; },
    },
    tabGroups: {},
    runtime: {},
  };

  let boundTabId = null;
  let boundCid = null;
  let refreshedTabId = null;

  const tabmap = {
    async get(id) { return id === 50 ? 'c_old' : null; },
    async bind(id, cid) { boundTabId = id; boundCid = cid; },
  };

  const groups = {
    async containerForGroup(gid) { return gid === 123 ? 'c_new' : null; },
  };

  const rules = {
    async refreshTab(id) { refreshedTabId = id; },
  };

  setupBindingListeners(fakeApi, {
    tabmap,
    groups,
    rules,
    registry: {},
    jars: { async flushAll() {} },
    ensureReady: async () => {},
  });

  await onUpdated.emit(50, { groupId: 123 });

  assert.equal(boundTabId, 50);
  assert.equal(boundCid, 'c_new');
  assert.equal(refreshedTabId, 50);
  assert.equal(reloadedTabId, 50);
});

test('T-306: tabGroups.onUpdated retitles group to matching container -> binds tabs', async () => {
  const onUpdated = createMockEventEmitter();
  const fakeApi = {
    tabs: {
      async query() {
        return [{ id: 10, groupId: 77 }, { id: 11, groupId: 77 }, { id: 12, groupId: 99 }];
      },
    },
    tabGroups: { onUpdated },
    runtime: {},
  };

  const bound = [];
  const refreshed = [];

  const registry = {
    async list() {
      return [{ id: 'c_pers', name: 'Personal', color: 'red', icon: 'cart' }];
    },
  };

  const tabmap = {
    async bind(id, cid) { bound.push({ id, cid }); },
  };

  const rules = {
    async refreshTab(id) { refreshed.push(id); },
  };

  setupBindingListeners(fakeApi, {
    registry,
    tabmap,
    rules,
    groups: {},
    jars: { async flushAll() {} },
    ensureReady: async () => {},
  });

  // Title matches '🛒 Personal'
  await onUpdated.emit({ id: 77, title: '🛒 Personal', windowId: 1 });

  assert.deepEqual(bound, [
    { id: 10, cid: 'c_pers' },
    { id: 11, cid: 'c_pers' },
  ]);
  assert.deepEqual(refreshed, [10, 11]);
});

test('T-306: tabGroups.onUpdated retitles group to unknown title -> unbinds and sets badge', async () => {
  const onUpdated = createMockEventEmitter();
  let badgeTabId = null;
  let badgeText = null;

  const fakeApi = {
    tabs: {
      async query() {
        return [{ id: 25, groupId: 88 }];
      },
    },
    tabGroups: { onUpdated },
    action: {
      async setBadgeText({ tabId, text }) {
        badgeTabId = tabId;
        badgeText = text;
      },
    },
    runtime: {},
  };

  let unboundId = null;
  let removedRuleId = null;

  setupBindingListeners(fakeApi, {
    registry: { async list() { return []; } },
    tabmap: { async unbind(id) { unboundId = id; } },
    rules: { async removeTab(id) { removedRuleId = id; } },
    groups: {},
    jars: { async flushAll() {} },
    ensureReady: async () => {},
  });

  await onUpdated.emit({ id: 88, title: 'Random Unknown Title', windowId: 1 });

  assert.equal(unboundId, 25);
  assert.equal(removedRuleId, 25);
  assert.equal(badgeTabId, 25);
  assert.equal(badgeText, '!');
});

test('T-306: tabs.onCreated with openerTabId inherits parent container and rules', async () => {
  const onCreated = createMockEventEmitter();
  let groupedTabId = null;
  const fakeApi = {
    tabs: { onCreated },
    tabGroups: {},
    runtime: {},
  };

  let boundTabId = null;
  let boundCid = null;
  let refreshedTabId = null;

  const tabmap = {
    async get(id) { return id === 1 ? 'c_parent' : null; },
    async bind(id, cid) { boundTabId = id; boundCid = cid; },
  };

  const registry = {
    async get(id) { return id === 'c_parent' ? { id: 'c_parent', name: 'Work', color: 'blue', icon: 'briefcase' } : null; },
  };

  const groups = {
    async ensureGroup(winId, c, tabId) { groupedTabId = tabId; return 5; },
  };

  const rules = {
    async refreshTab(id) { refreshedTabId = id; },
  };

  setupBindingListeners(fakeApi, {
    tabmap,
    registry,
    groups,
    rules,
    jars: { async flushAll() {} },
    ensureReady: async () => {},
  });

  // Spawn new tab 2 from parent tab 1
  await onCreated.emit({ id: 2, openerTabId: 1, windowId: 1 });

  assert.equal(boundTabId, 2);
  assert.equal(boundCid, 'c_parent');
  assert.equal(groupedTabId, 2);
  assert.equal(refreshedTabId, 2);
});

test('T-307: ensureReady and recovery after restart (I4, Section 21.1 and 21.6)', async () => {
  const storage = createMockStorage();
  let recoverCalls = 0;

  const fakeAdapter = {
    async recover() {
      recoverCalls++;
    },
  };

  const ensureReady = makeEnsureReady(storage, fakeAdapter);

  // 1. Initial call runs recover() because ac.ready is false
  await ensureReady();
  assert.equal(recoverCalls, 1);
  assert.equal(storage._session['ac.ready'], true);

  // 2. Second call in same browser session is a no-op (idempotent)
  await ensureReady();
  assert.equal(recoverCalls, 1);
});

