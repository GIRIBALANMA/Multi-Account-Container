// src/adapters/chromium/groups.js
import { ICON_EMOJI } from '../../core/constants.js';

const KEY_GROUPMAP = 'ac.groupMap';

/**
 * Returns exact tab group title for a container: `${emoji} ${name}`
 * @param {{ name: string, icon: string }} container
 */
export function titleFor(container) {
  const emoji = ICON_EMOJI[container.icon] || '⚪';
  return `${emoji} ${container.name}`;
}

/**
 * Manages tab groups binding and lookup for containers.
 * @param {object} api browser / chrome API
 * @param {ReturnType<import('../../core/storage.js').makeStorage>} storage
 * @param {ReturnType<import('../../core/registry.js').makeRegistry>} registry
 */
export function makeGroups(api, storage, registry) {
  async function loadGroupMap() {
    const data = await storage.getSession(KEY_GROUPMAP);
    return { ...(data[KEY_GROUPMAP] || {}) };
  }

  async function setGroupMapping(groupId, containerId) {
    const map = await loadGroupMap();
    map[String(groupId)] = containerId;
    await storage.setSession({ [KEY_GROUPMAP]: map });
  }

  async function removeGroupMapping(groupId) {
    const map = await loadGroupMap();
    if (delete map[String(groupId)]) {
      await storage.setSession({ [KEY_GROUPMAP]: map });
    }
  }

  return {
    titleFor,

    /**
     * Finds an existing group by exact title in the specified window,
     * or creates a new tab group around tabId.
     *
     * @param {number} windowId
     * @param {object} container
     * @param {number} tabId
     * @returns {Promise<number>} groupId
     */
    async ensureGroup(windowId, container, tabId) {
      const targetTitle = titleFor(container);
      const queryFilter = windowId ? { windowId } : {};
      const groups = await api.tabGroups.query(queryFilter);
      const existing = groups.find((g) => g.title === targetTitle);

      let groupId;
      if (existing) {
        groupId = existing.id;
        if (tabId !== undefined && tabId !== null) {
          await api.tabs.group({ tabIds: [tabId], groupId });
        }
      } else {
        const createProps = windowId ? { windowId } : {};
        if (tabId !== undefined && tabId !== null) {
          groupId = await api.tabs.group({ tabIds: [tabId], createProperties: createProps });
        } else {
          // If no tabId passed, must create a dummy tab or caller must supply tabId
          throw new Error('tabId is required to create a new tab group');
        }
        await setGroupMapping(groupId, container.id);
        await api.tabGroups.update(groupId, {
          title: targetTitle,
          color: container.color,
        });
      }

      await setGroupMapping(groupId, container.id);
      return groupId;
    },

    /**
     * Resolves the containerId for a groupId by checking exact title match against registry.
     * @param {number} groupId
     * @returns {Promise<string|null>} containerId
     */
    async containerForGroup(groupId) {
      const map = await loadGroupMap();
      if (map[String(groupId)]) {
        return map[String(groupId)];
      }
      try {
        const group = await api.tabGroups.get(groupId);
        if (!group) return null;
        const containers = await registry.list();
        const match = containers.find((c) => titleFor(c) === group.title);
        if (match) {
          await setGroupMapping(groupId, match.id);
          return match.id;
        }
      } catch {
        // Group might not exist or tabGroups.get failed
      }
      return null;
    },

    /**
     * Syncs title and color to all existing tab groups associated with this container.
     * @param {object} container
     */
    async syncAll(container) {
      const map = await loadGroupMap();
      const newTitle = titleFor(container);
      const allGroups = await api.tabGroups.query({});

      for (const group of allGroups) {
        const mappedCid = map[String(group.id)];
        if (mappedCid === container.id) {
          await api.tabGroups.update(group.id, {
            title: newTitle,
            color: container.color,
          });
        }
      }
    },

    setGroupMapping,
    removeGroupMapping,
  };
}
