// src/core/storage.js

/**
 * Normalizes an API call to return a Promise whether the underlying API is Promise-based or callback-based.
 */
function promisify(fn, ...args) {
  return new Promise((resolve, reject) => {
    try {
      const res = fn(...args, (result) => {
        const err = typeof chrome !== 'undefined' && chrome.runtime?.lastError;
        if (err) reject(new Error(err.message || String(err)));
        else resolve(result || {});
      });
      if (res && typeof res.then === 'function') {
        res.then(resolve, reject);
      }
    } catch (e) {
      reject(e);
    }
  });
}

/**
 * Creates the storage abstraction over storage.local and storage.session.
 * @param {object} api browser or chrome API object
 */
export function makeStorage(api) {
  const local = api?.storage?.local;
  const session = api?.storage?.session;

  return {
    async getLocal(keys) {
      if (!local) return {};
      return await promisify(local.get.bind(local), keys);
    },
    async setLocal(obj) {
      if (!local) return;
      await promisify(local.set.bind(local), obj);
    },
    async getSession(keys) {
      if (!session) return {};
      return await promisify(session.get.bind(session), keys);
    },
    async setSession(obj) {
      if (!session) return;
      await promisify(session.set.bind(session), obj);
    },
  };
}

