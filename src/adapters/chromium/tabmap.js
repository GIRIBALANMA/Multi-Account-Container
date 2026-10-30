// src/adapters/chromium/tabmap.js
//
// Tab→Container binding map.
// Dual-write: session (fast in-process) + local (survives browser restart).
// On startup (session wiped), hydrate from local and validate against live tabs.

const KEY_TABMAP = 'ac.tabMap';
const KEY_TABMAP_PERSIST = 'ac.tabMapPersist';

/**
 * Manages tabId <-> containerId bindings.
 * @param {ReturnType<import('../../core/storage.js').makeStorage>} storage
 */
export function makeTabmap(storage) {
  let memoryCache = null;

  async function loadMap() {
    if (memoryCache !== null) return memoryCache;
    // Try session first
    const sData = await storage.getSession(KEY_TABMAP);
    const sessionMap = sData[KEY_TABMAP] || null;
    if (sessionMap && Object.keys(sessionMap).length > 0) {
      memoryCache = { ...sessionMap };
      return memoryCache;
    }
    // Session was wiped (restart) — hydrate from local persistent copy
    const lData = await storage.getLocal(KEY_TABMAP_PERSIST);
    memoryCache = { ...(lData[KEY_TABMAP_PERSIST] || {}) };
    if (Object.keys(memoryCache).length > 0) {
      // Repopulate session from local so subsequent reads are fast
      await storage.setSession({ [KEY_TABMAP]: { ...memoryCache } });
    }
    return memoryCache;
  }

  async function persistMap() {
    // Write to both session (fast) and local (durable across restarts)
    await storage.setSession({ [KEY_TABMAP]: { ...memoryCache } });
    await storage.setLocal({ [KEY_TABMAP_PERSIST]: { ...memoryCache } });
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

    /**
     * Prune stale entries (tab IDs that no longer exist in the browser).
     * Call this during recover() to keep the persist map clean.
     * @param {Set<number>} liveTabIds - Set of currently open tab IDs
     */
    async pruneStale(liveTabIds) {
      const map = await loadMap();
      let changed = false;
      for (const key of Object.keys(map)) {
        if (!liveTabIds.has(Number(key))) {
          delete map[key];
          changed = true;
        }
      }
      if (changed) await persistMap();
    },
  };
}

