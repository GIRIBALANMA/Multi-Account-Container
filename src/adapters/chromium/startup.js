// src/adapters/chromium/startup.js
import { titleFor } from './groups.js';

const KEY_READY = 'ac.ready';

/**
 * Creates the ensureReady helper (Section 21.1).
 * Idempotent: checks storage.session('ac.ready'); if false, runs adapter.recover() and sets ac.ready = true.
 *
 * @param {ReturnType<import('../../core/storage.js').makeStorage>} storage
 * @param {import('./index.js').IsolationAdapter} adapter
 */
export function makeEnsureReady(storage, adapter) {
  let readyPromise = null;

  return async function ensureReady() {
    if (!readyPromise) {
      readyPromise = (async () => {
        const data = await storage.getSession(KEY_READY);
        if (!data[KEY_READY]) {
          await adapter.recover();
          await storage.setSession({ [KEY_READY]: true });
        }
      })().catch((err) => {
        readyPromise = null;
        throw err;
      });
    }
    return readyPromise;
  };
}

/**
 * Registers all Chromium binding event listeners (Section 21.2).
 *
 * @param {object} api browser / chrome API
 * @param {{
 *   storage: ReturnType<import('../../core/storage.js').makeStorage>,
 *   registry: ReturnType<import('../../core/registry.js').makeRegistry>,
 *   tabmap: ReturnType<import('./tabmap.js').makeTabmap>,
 *   groups: ReturnType<import('./groups.js').makeGroups>,
 *   rules: ReturnType<import('./rules.js').makeRules>,
 *   jars: ReturnType<import('./jars.js').makeJars>,
 *   ensureReady: () => Promise<void>
 * }} deps
 */
export function setupBindingListeners(api, deps) {
  const { registry, tabmap, groups, rules, jars, ensureReady } = deps;

  // 1. tabs.onUpdated (moving between groups, ungrouping)
  api.tabs?.onUpdated?.addListener(async (tabId, changeInfo) => {
    if (changeInfo.groupId !== undefined) {
      await ensureReady();
      const sData = typeof deps.storage?.getLocal === 'function' ? await deps.storage.getLocal('ac.settings') : null;
      const useTabGroups = sData ? (sData['ac.settings']?.useTabGroups === true) : true;
      if (!useTabGroups) {
        return;
      }
      const newGroupId = changeInfo.groupId;
      if (newGroupId === -1) {
        // Ungrouped: check if tab still has container title prefix before unbinding
        let preserve = false;
        try {
          const tab = await api.tabs.get(tabId);
          if (tab && tab.title && tab.title.startsWith('[')) {
            const containers = await registry.list();
            if (containers.some((c) => tab.title.startsWith(`[${c.name}]`))) {
              preserve = true;
            }
          }
        } catch {}

        if (!preserve) {
          await tabmap.unbind(tabId);
          await rules.removeTab(tabId);
        }
      } else {
        // Moved to a group: check if group belongs to a container
        const cid = await groups.containerForGroup(newGroupId);
        if (cid) {
          const oldCid = await tabmap.get(tabId);
          await tabmap.bind(tabId, cid);
          await rules.refreshTab(tabId);
          if (oldCid && oldCid !== cid) {
            try {
              await api.tabs.reload(tabId);
            } catch {}
          }
        } else {
          // Check if group is a confirmed non-container group (has non-empty title that doesn't match)
          let confirmedNonContainer = false;
          try {
            const group = await api.tabGroups.get(newGroupId);
            if (group && group.title && group.title.trim() !== '') {
              confirmedNonContainer = true;
            }
          } catch {}
          if (confirmedNonContainer) {
            await tabmap.unbind(tabId);
            await rules.removeTab(tabId);
          }
        }
      }
    }
  });

  // 2. tabGroups.onUpdated (title changed)
  api.tabGroups?.onUpdated?.addListener(async (group) => {
    await ensureReady();
    const containers = await registry.list();
    const match = containers.find((c) => titleFor(c) === group.title);
    const tabsInWindow = await api.tabs.query({ windowId: group.windowId });
    const groupTabs = tabsInWindow.filter((t) => t.groupId === group.id);

    if (match) {
      for (const t of groupTabs) {
        await tabmap.bind(t.id, match.id);
        await rules.refreshTab(t.id);
      }
    } else if (group.title && group.title.trim() !== '') {
      // Confirmed non-container title (user renamed group away) -> unbind tabs
      for (const t of groupTabs) {
        await tabmap.unbind(t.id);
        await rules.removeTab(t.id);
        try {
          await api.action?.setBadgeText?.({ tabId: t.id, text: '!' });
        } catch {}
      }
    }
  });

  // 3. tabGroups.onRemoved
  api.tabGroups?.onRemoved?.addListener(async (group) => {
    await ensureReady();
    await groups.removeGroupMapping(group.id);
  });

  // 4. tabs.onRemoved
  api.tabs?.onRemoved?.addListener(async (tabId) => {
    await ensureReady();
    await tabmap.unbind(tabId);
    await rules.removeTab(tabId);
    await jars.flushAll();
  });

  // 5. tabs.onCreated (group & opener inheritance)
  api.tabs?.onCreated?.addListener(async (tab) => {
    await ensureReady();
    if (tab.groupId && tab.groupId !== -1) {
      const cid = await groups.containerForGroup(tab.groupId);
      if (cid) {
        await tabmap.bind(tab.id, cid);
        await rules.refreshTab(tab.id);
        return;
      }
    }
    if (tab.openerTabId) {
      const parentCid = await tabmap.get(tab.openerTabId);
      if (parentCid) {
        const container = await registry.get(parentCid);
        if (container) {
          await tabmap.bind(tab.id, parentCid);
          const sData = typeof deps.storage?.getLocal === 'function' ? await deps.storage.getLocal('ac.settings') : null;
          const useTabGroups = sData ? (sData['ac.settings']?.useTabGroups === true) : true;
          if (useTabGroups) {
            try {
              await groups.ensureGroup(tab.windowId, container, tab.id);
            } catch {}
          }
          await rules.refreshTab(tab.id);
        }
      }
    }
  });

  // 6. runtime.onSuspend
  api.runtime?.onSuspend?.addListener(async () => {
    await jars.flushAll();
  });
}
