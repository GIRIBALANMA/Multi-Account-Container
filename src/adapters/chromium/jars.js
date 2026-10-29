// src/adapters/chromium/jars.js
import { CookieJar } from './cookiejar.js';
import { JAR_SAVE_DEBOUNCE_MS } from '../../core/constants.js';

const KEY_JARS = 'ac.jars';

/**
 * Manages per-container cookie jars with debounced persistence to storage.local.
 *
 * @param {ReturnType<import('../../core/storage.js').makeStorage>} storage
 * @param {() => number} [now]
 * @param {number} [debounceMs]
 */
export function makeJars(storage, now = Date.now, debounceMs = JAR_SAVE_DEBOUNCE_MS) {
  // cid -> { jar: CookieJar, origins: Set<string> }
  const cache = new Map();
  const timers = new Map(); // cid -> timeoutId
  let dirty = false;

  async function loadAllFromStorage() {
    const data = await storage.getLocal(KEY_JARS);
    return data[KEY_JARS] || {};
  }

  async function persistDirty() {
    try {
      // Clear pending timers
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();

      const stored = await loadAllFromStorage();
      for (const [cid, entry] of cache.entries()) {
        stored[cid] = {
          cookies: entry.jar.toJSON(),
          origins: Array.from(entry.origins),
        };
      }
      await storage.setLocal({ [KEY_JARS]: stored });
      dirty = false;
    } catch (err) {
      console.error('jars: persistDirty error:', err);
    }
  }

  return {
    async get(cid) {
      if (cache.has(cid)) {
        return cache.get(cid).jar;
      }
      const all = await loadAllFromStorage();
      const existing = all[cid];
      const jar = new CookieJar(existing?.cookies || []);
      const origins = new Set(existing?.origins || []);
      cache.set(cid, { jar, origins });
      return jar;
    },

    addOrigin(cid, origin) {
      if (!origin) return;
      if (!cache.has(cid)) {
        cache.set(cid, { jar: new CookieJar(), origins: new Set([origin]) });
      } else {
        cache.get(cid).origins.add(origin);
      }
      dirty = true;
    },

    save(cid) {
      dirty = true;
      if (timers.has(cid)) {
        clearTimeout(timers.get(cid));
      }
      const t = setTimeout(async () => {
        timers.delete(cid);
        if (dirty) {
          await persistDirty();
        }
      }, debounceMs);
      timers.set(cid, t);
    },

    async flushAll() {
      await persistDirty();
    },

    async clear(cid) {
      if (timers.has(cid)) {
        clearTimeout(timers.get(cid));
        timers.delete(cid);
      }
      cache.delete(cid);
      const all = await loadAllFromStorage();
      if (delete all[cid]) {
        await storage.setLocal({ [KEY_JARS]: all });
      }
    },
  };
}

