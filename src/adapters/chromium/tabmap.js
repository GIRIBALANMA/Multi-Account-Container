// src/adapters/chromium/tabmap.js

const KEY_TABMAP = 'ac.tabMap';

/**
 * Manages tabId <-> containerId bindings stored in storage.session.
 * @param {ReturnType<import('../../core/storage.js').makeStorage>} storage
 */
export function makeTabmap(storage) {
  let memoryCache = null;

  async function loadMap() {
    if (memoryCache !== null) return memoryCache;
    const data = await storage.getSession(KEY_TABMAP);
    memoryCache = { ...(data[KEY_TABMAP] || {}) };
    return memoryCache;
  }

  async function persistMap() {
    await storage.setSession({ [KEY_TABMAP]: { ...memoryCache } });
  }

  return {
    async get(tabId) {
      const map = await loadMap();
      return map[String(tabId)] || null;
    },

    async bind(tabId, cid) {
      const map = await loadMap();
      map[String(tabId)] = cid;
      await persistMap();
    },

    async unbind(tabId) {
      const map = await loadMap();
      if (delete map[String(tabId)]) {
        await persistMap();
      }
    },

    async tabsOf(cid) {
      const map = await loadMap();
      return Object.entries(map)
        .filter(([, c]) => c === cid)
        .map(([t]) => Number(t));
    },

    async all() {
      const map = await loadMap();
      return { ...map };
    },
  };
}

