// src/adapters/chromium/index.js
import { titleFor } from './groups.js';

const KEY_KNOWNHOSTS = 'ac.knownHosts';
const KEY_RELOADED = 'ac.reloaded';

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
     */
    async recover() {
      // 1. Clear previous session rules
      await rules.removeAll();

      // 2. Query tab groups and match by exact title
      const containers = await registry.list();
      const allGroups = await api.tabGroups.query({});
      const groupMap = {}; // groupId -> containerId

      for (const g of allGroups) {
        const match = containers.find((c) => titleFor(c) === g.title);
        if (match) {
          groupMap[String(g.id)] = match.id;
          await groups.setGroupMapping(g.id, match.id);
        }
      }

      // 3. Query all tabs and bind tabs in mapped groups or matched title
      const allTabs = await api.tabs.query({});
      const boundTabIds = [];

      const sData = typeof storage.getLocal === 'function' ? await storage.getLocal('ac.settings') : null;
      const useTabGroups = sData ? (sData['ac.settings']?.useTabGroups === true) : true;

      for (const tab of allTabs) {
        let cid = null;

        // A. Primary: Tab Group match
        if (tab.groupId && groupMap[String(tab.groupId)]) {
          cid = groupMap[String(tab.groupId)];
        }

        // B. Secondary: Tab title prefix match [ContainerName]
        if (!cid && tab.title) {
          const match = containers.find((c) => {
            const prefix = `[${c.name}]`;
            return tab.title.startsWith(prefix) || tab.title.includes(prefix);
          });
          if (match) {
            cid = match.id;
            if (useTabGroups && tab.id) {
              try {
                await groups.ensureGroup(tab.windowId, match, tab.id);
              } catch {}
            }
          }
        }

        if (cid) {
          await tabmap.bind(tab.id, cid);
          boundTabIds.push(tab.id);
        }
      }

      // 4. Rebuild DNR rules for each bound tab
      for (const tid of boundTabIds) {
        await rules.refreshTab(tid);
      }

      // 5. Reload bound tabs once if needed (restore race mitigation)
      const data = await storage.getSession(KEY_RELOADED);
      const reloaded = new Set(data[KEY_RELOADED] || []);

      for (const tid of boundTabIds) {
        if (!reloaded.has(tid)) {
          try {
            await api.tabs.reload(tid);
          } catch {}
          reloaded.add(tid);
        }
      }
      await storage.setSession({ [KEY_RELOADED]: Array.from(reloaded) });
    },
  };
}

