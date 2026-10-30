// test/unit/tabmap-groups.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTabmap } from '../../src/adapters/chromium/tabmap.js';
import { makeGroups, titleFor } from '../../src/adapters/chromium/groups.js';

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

test('tabmap: bind, get, tabsOf, unbind, all', async () => {
  const storage = createMockStorage();
  const tabmap = makeTabmap(storage);

  await tabmap.bind(101, 'c_work');
  await tabmap.bind(102, 'c_work');
  await tabmap.bind(103, 'c_pers');

  assert.equal(await tabmap.get(101), 'c_work');
  assert.equal(await tabmap.get(103), 'c_pers');
  assert.equal(await tabmap.get(999), null);

  const workTabs = await tabmap.tabsOf('c_work');
  assert.deepEqual(workTabs.sort(), [101, 102]);

  await tabmap.unbind(101);
  assert.equal(await tabmap.get(101), null);
  assert.deepEqual(await tabmap.tabsOf('c_work'), [102]);

  const all = await tabmap.all();
  assert.deepEqual(all, { '102': 'c_work', '103': 'c_pers' });
});

test('groups: titleFor conforms to D8 icons and D9 format', () => {
  assert.equal(titleFor({ name: 'Work', icon: 'briefcase' }), '💼 Work');
  assert.equal(titleFor({ name: 'Banking', icon: 'dollar' }), '💲 Banking');
  assert.equal(titleFor({ name: 'Shop', icon: 'cart' }), '🛒 Shop');
  assert.equal(titleFor({ name: 'Private', icon: 'fingerprint' }), '🔒 Private');
  assert.equal(titleFor({ name: 'Holidays', icon: 'vacation' }), '✈️ Holidays');
});

test('groups: ensureGroup creates or finds group by exact title', async () => {
  let nextGroupId = 500;
  const groupsStore = [];
  const tabGroupsMap = {};

  const fakeApi = {
    tabs: {
      async group({ tabIds, groupId, createProperties }) {
        if (groupId) {
          for (const tid of tabIds) tabGroupsMap[tid] = groupId;
          return groupId;
        }
        const gid = nextGroupId++;
        groupsStore.push({ id: gid, title: '', color: '', windowId: createProperties?.windowId || 1 });
        for (const tid of tabIds) tabGroupsMap[tid] = gid;
        return gid;
      },
    },
    tabGroups: {
      async query(filter) {
        return groupsStore.filter((g) => !filter.windowId || g.windowId === filter.windowId);
      },
      async update(groupId, patch) {
        const g = groupsStore.find((x) => x.id === groupId);
        if (g) Object.assign(g, patch);
        return g;
      },
      async get(groupId) {
        return groupsStore.find((x) => x.id === groupId) || null;
      },
    },
  };

  const fakeRegistry = {
    async list() {
      return [{ id: 'c_work', name: 'Work', color: 'blue', icon: 'briefcase' }];
    },
  };

  const storage = createMockStorage();
  const groups = makeGroups(fakeApi, storage, fakeRegistry);

  const container = { id: 'c_work', name: 'Work', color: 'blue', icon: 'briefcase' };

  // 1. Group does not exist yet -> creates it around tab 1
  const gid1 = await groups.ensureGroup(1, container, 1);
  assert.equal(gid1, 500);
  assert.equal(groupsStore[0].title, '💼 Work');
  assert.equal(groupsStore[0].color, 'blue');

  // 2. Group already exists -> reuses same group for tab 2
  const gid2 = await groups.ensureGroup(1, container, 2);
  assert.equal(gid2, 500);
  assert.equal(groupsStore.length, 1);

  // 3. containerForGroup resolves exact match
  const resolvedCid = await groups.containerForGroup(500);
  assert.equal(resolvedCid, 'c_work');

  // 4. syncAll updates title and color
  await groups.syncAll({ id: 'c_work', name: 'Office', color: 'cyan', icon: 'briefcase' });
  assert.equal(groupsStore[0].title, '💼 Office');
  assert.equal(groupsStore[0].color, 'cyan');
});
