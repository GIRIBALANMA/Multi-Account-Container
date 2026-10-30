// src/adapters/chromium/index.js

const KEY_KNOWNHOSTS = 'ac.knownHosts';

/**
 * Chromium Isolation Adapter.
 * Bridges core and UI to Chromium tab groups, per-container cookie jars, and DNR session rules.
 *
 * @param {object} api browser / chrome API
 * @param {{
 *   registry: ReturnType<import('../../core/registry.js').makeRegistry>,
 *   storage: ReturnType<import('../../core/storage.js').makeStorage>,
 *   tabmap: ReturnType<import('./tabmap.js').makeTabmap>,
 *   groups: ReturnType<import('./groups.js').makeGroups>,
 *   jars: ReturnType<import('./jars.js').makeJars>,
 *   rules: ReturnType<import('./rules.js').makeRules>,
 *   now?: () => number
 * }} deps
 */
export function makeChromiumAdapter(api, deps) {
  const { registry, storage, tabmap, groups, jars, rules } = deps;

  return {
    async onContainerCreated(c) {
      await jars.get(c.id);
    },

    async onContainerUpdated(c) {
      await groups.syncAll(c);
    },

    async onContainerDeleted(id) {
      const tabs = await tabmap.tabsOf(id);
      if (tabs.length > 0) {
        try {
          await api.tabs.remove(tabs);
        } catch {
          // ignore if tabs were already closed
        }
      }

      for (const tid of tabs) {
        await tabmap.unbind(tid);
        await rules.removeTab(tid);
      }

      await jars.clear(id);

      // Clean knownHosts for this container
      const data = await storage.getSession(KEY_KNOWNHOSTS);
      const known = data[KEY_KNOWNHOSTS] || {};
      if (delete known[id]) {
        await storage.setSession({ [KEY_KNOWNHOSTS]: known });
      }

      await registry.remove(id);
    },

    /**
     * Opens a new tab in a container.
     * CRITICAL ORDER (Section 21.3):
     * 1. create tab with about:blank
     * 2. bind tab in tabmap
     * 3. ensureGroup (add tab to container's group in that window)
     * 4. refreshTab (install DNR rules BEFORE navigation)
     * 5. update tab url to start navigation
     */
    async openTab(containerId, url, windowId) {
      const container = await registry.get(containerId);
      if (!container) {
        throw new Error(`Container ${containerId} not found`);
      }

      const createProps = { url: 'about:blank', active: true };
      if (windowId !== undefined && windowId !== null) {
        createProps.windowId = windowId;
      }

      const tab = await api.tabs.create(createProps);
      await tabmap.bind(tab.id, containerId);

      const sData = typeof storage.getLocal === 'function' ? await storage.getLocal('ac.settings') : null;
      const useTabGroups = sData ? (sData['ac.settings']?.useTabGroups === true) : true;
      if (useTabGroups) {
        const targetWindowId = tab.windowId || windowId;
        await groups.ensureGroup(targetWindowId, container, tab.id);
      }

      // Install DNR rules BEFORE navigation request begins
      await rules.refreshTab(tab.id);

      if (url) {
        await api.tabs.update(tab.id, { url });
      }

      return tab.id;
    },

    async getContainerOfTab(tabId) {
      return await tabmap.get(tabId);
    },

    async moveTab(tabId, newContainerId) {
      if (!newContainerId) {
        // Ungroup and unbind
        try {
          await api.tabs.ungroup(tabId);
        } catch {}
        await tabmap.unbind(tabId);
        await rules.removeTab(tabId);
        await api.tabs.reload(tabId);
        return;
      }

      const container = await registry.get(newContainerId);
      if (!container) {
        throw new Error(`Container ${newContainerId} not found`);
      }

      const sData = typeof storage.getLocal === 'function' ? await storage.getLocal('ac.settings') : null;
      const useTabGroups = sData ? (sData['ac.settings']?.useTabGroups === true) : true;
      if (useTabGroups) {
        const tab = await api.tabs.get(tabId);
        await groups.ensureGroup(tab.windowId, container, tabId);
      } else {
        try {
          await api.tabs.ungroup(tabId);
        } catch {}
      }
      await tabmap.bind(tabId, newContainerId);
      await rules.refreshTab(tabId);
      await api.tabs.reload(tabId);
    },

    async clearData(id) {
      await jars.clear(id);
      const data = await storage.getSession(KEY_KNOWNHOSTS);
      const known = data[KEY_KNOWNHOSTS] || {};
      if (delete known[id]) {
        await storage.setSession({ [KEY_KNOWNHOSTS]: known });
      }
      await rules.refreshContainer(id);
    },

    async listTabs(id) {
      return await tabmap.tabsOf(id);
    },

    /**
     * Browser restart recovery (Section 21.6)
     * Uses persisted tabmap (local storage) — no title/group heuristics needed.
     */
    async recover() {
      // 1. Clear previous session DNR rules (session rules are always wiped on restart anyway)
      await rules.removeAll();

      // 2. Get all currently open tabs to validate persisted entries
      const allTabs = await api.tabs.query({});
      const liveTabIds = new Set(allTabs.map((t) => t.id));

      // 3. Prune stale tab entries (tabs that no longer exist after restart)
      await tabmap.pruneStale(liveTabIds);

      // 4. Load the now-clean persisted map and rebuild DNR rules
      const persistedMap = await tabmap.all();
      const boundTabIds = [];

      for (const [tabIdStr, cid] of Object.entries(persistedMap)) {
        const tabId = Number(tabIdStr);
        if (!liveTabIds.has(tabId)) continue;

        // Verify container still exists (user may have deleted it)
        const container = await registry.get(cid);
        if (!container) {
          await tabmap.unbind(tabId);
          continue;
        }

        // Rebind (re-hydrates session map entry) and refresh DNR rules
        await tabmap.bind(tabId, cid);
        boundTabIds.push(tabId);
      }

      // 5. Rebuild DNR rules for all recovered tabs
      for (const tid of boundTabIds) {
        await rules.refreshTab(tid);
      }

      // 6. Reload tabs that are stuck on about:blank or an error page
      //    (do NOT reload tabs that already loaded successfully)
      for (const tid of boundTabIds) {
        try {
          const tab = await api.tabs.get(tid);
          const url = tab.url || '';
          const isBlankOrError =
            url === 'about:blank' ||
            url === '' ||
            url.startsWith('chrome-error://') ||
            url.startsWith('about:neterror');
          if (isBlankOrError) {
            await api.tabs.reload(tid);
          }
        } catch {
          // tab may have closed between query and now
        }
      }
    },
  };
}

