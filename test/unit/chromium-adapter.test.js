// test/unit/chromium-adapter.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeChromiumAdapter } from '../../src/adapters/chromium/index.js';

function createMockStorage() {
  const store = {};
  return {
    async getSession(k) {
      if (typeof k === 'string') return { [k]: store[k] };
      const out = {};
      for (const key of k) out[key] = store[key];
      return out;
    },
    async setSession(obj) {
      Object.assign(store, obj);
    },
    _store: store,
  };
}

test('adapter.openTab: strictly executes Section 21.3 order (bind & rules BEFORE tabs.update)', async () => {
  const callSequence = [];

  const fakeApi = {
    tabs: {
      async create(props) {
        callSequence.push({ step: 'tabs.create', url: props.url });
        return { id: 77, windowId: 1 };
      },
      async update(tabId, props) {
        callSequence.push({ step: 'tabs.update', tabId, url: props.url });
        return { id: tabId, url: props.url };
      },
    },
  };

  const fakeRegistry = {
    async get(id) {
      return id === 'c_work' ? { id: 'c_work', name: 'Work', color: 'blue', icon: 'briefcase' } : null;
    },
  };

  const fakeTabmap = {
    async bind(tabId, cid) {
      callSequence.push({ step: 'tabmap.bind', tabId, cid });
    },
    async tabsOf() { return []; },
  };

  const fakeGroups = {
    async ensureGroup(windowId, container, tabId) {
      callSequence.push({ step: 'groups.ensureGroup', windowId, tabId });
      return 10;
    },
  };

  const fakeRules = {
    async refreshTab(tabId) {
      callSequence.push({ step: 'rules.refreshTab', tabId });
    },
  };

  const fakeJars = {
    async get() {},
    async clear() {},
  };

  const adapter = makeChromiumAdapter(fakeApi, {
    registry: fakeRegistry,
    storage: createMockStorage(),
    tabmap: fakeTabmap,
    groups: fakeGroups,
    jars: fakeJars,
    rules: fakeRules,
  });

  const tabId = await adapter.openTab('c_work', 'https://github.com/login', 1);
  assert.equal(tabId, 77);

  // Assert exact sequence
  const steps = callSequence.map((c) => c.step);
  assert.deepEqual(steps, [
    'tabs.create',        // 1: about:blank
    'tabmap.bind',        // 2: bind tabId
    'groups.ensureGroup', // 3: group tab
    'rules.refreshTab',   // 4: install DNR session rules
    'tabs.update',        // 5: start real navigation AFTER rules are in place
  ]);
  assert.equal(callSequence[0].url, 'about:blank');
  assert.equal(callSequence[4].url, 'https://github.com/login');
});

test('adapter.onContainerDeleted: closes tabs, removes rules & jars, purges registry (21.7)', async () => {
  const removedTabs = [];
  const fakeApi = {
    tabs: {
      async remove(tids) {
        removedTabs.push(...tids);
      },
    },
  };

  let clearedJarCid = null;
  const unbindCalls = [];
  const removeRuleCalls = [];
  let registryRemovedId = null;

  const fakeTabmap = {
    async tabsOf(cid) {
      return cid === 'c_del' ? [1, 2] : [];
    },
    async unbind(tid) {
      unbindCalls.push(tid);
    },
  };

  const fakeRules = {
    async removeTab(tid) {
      removeRuleCalls.push(tid);
    },
  };

  const fakeJars = {
    async clear(cid) {
      clearedJarCid = cid;
    },
  };

  const fakeRegistry = {
    async remove(id) {
      registryRemovedId = id;
    },
  };

  const storage = createMockStorage();
  storage._store['ac.knownHosts'] = { c_del: ['example.com'] };

  const adapter = makeChromiumAdapter(fakeApi, {
    registry: fakeRegistry,
    storage,
    tabmap: fakeTabmap,
    groups: {},
    jars: fakeJars,
    rules: fakeRules,
  });

  await adapter.onContainerDeleted('c_del');

  assert.deepEqual(removedTabs, [1, 2]);
  assert.deepEqual(unbindCalls, [1, 2]);
  assert.deepEqual(removeRuleCalls, [1, 2]);
  assert.equal(clearedJarCid, 'c_del');
  assert.equal(registryRemovedId, 'c_del');
  assert.equal(storage._store['ac.knownHosts'].c_del, undefined);
});

test('adapter.moveTab: regroups tab, swaps rules, and reloads tab', async () => {
  let reloadedTabId = null;
  let ensuredGroupTabId = null;
  let boundCid = null;
  let refreshedTabId = null;

  const fakeApi = {
    tabs: {
      async get(tid) {
        return { id: tid, windowId: 5 };
      },
      async reload(tid) {
        reloadedTabId = tid;
      },
    },
  };

  const fakeRegistry = {
    async get(id) {
      return { id, name: 'Personal', color: 'red', icon: 'cart' };
    },
  };

  const fakeGroups = {
    async ensureGroup(winId, c, tabId) {
      ensuredGroupTabId = tabId;
      return 20;
    },
  };

  const fakeTabmap = {
    async bind(tid, cid) {
      boundCid = cid;
    },
  };

  const fakeRules = {
    async refreshTab(tid) {
      refreshedTabId = tid;
    },
  };

  const adapter = makeChromiumAdapter(fakeApi, {
    registry: fakeRegistry,
    storage: createMockStorage(),
    tabmap: fakeTabmap,
    groups: fakeGroups,
    jars: { async get() {} },
    rules: fakeRules,
  });

  await adapter.moveTab(44, 'c_pers');

  assert.equal(ensuredGroupTabId, 44);
  assert.equal(boundCid, 'c_pers');
  assert.equal(refreshedTabId, 44);
  assert.equal(reloadedTabId, 44);
});

test('adapter.clearData: clears jars and refreshes container rules', async () => {
  let clearedCid = null;
  let refreshedContainerId = null;

  const storage = createMockStorage();
  storage._store['ac.knownHosts'] = { c_target: ['site.com'] };

  const adapter = makeChromiumAdapter({}, {
    registry: {},
    storage,
    tabmap: {},
    groups: {},
    jars: {
      async clear(id) { clearedCid = id; },
    },
    rules: {
      async refreshContainer(id) { refreshedContainerId = id; },
    },
  });

  await adapter.clearData('c_target');

  assert.equal(clearedCid, 'c_target');
  assert.equal(refreshedContainerId, 'c_target');
  assert.equal(storage._store['ac.knownHosts'].c_target, undefined);
});

