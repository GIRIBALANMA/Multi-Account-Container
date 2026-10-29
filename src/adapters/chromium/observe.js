// src/adapters/chromium/observe.js

const KEY_KNOWNHOSTS = 'ac.knownHosts';

/**
 * Creates webRequest observers for Set-Cookie capture and known hosts discovery.
 *
 * @param {object} api browser / chrome API
 * @param {{
 *   tabmap: ReturnType<import('./tabmap.js').makeTabmap>,
 *   jars: ReturnType<import('./jars.js').makeJars>,
 *   rules: ReturnType<import('./rules.js').makeRules>,
 *   storage: ReturnType<import('../../core/storage.js').makeStorage>
 * }} deps
 */
export function makeObserver(api, { tabmap, jars, rules, storage }) {
  async function getKnownHostsMap() {
    const data = await storage.getSession(KEY_KNOWNHOSTS);
    return { ...(data[KEY_KNOWNHOSTS] || {}) };
  }

  return {
    async onHeadersReceived(details) {
      if (!details || typeof details.tabId !== 'number' || details.tabId < 0) {
        return;
      }

      const cid = await tabmap.get(details.tabId);
      if (!cid) return;

      const headers = details.responseHeaders || [];
      const setCookies = headers.filter(
        (h) => h.name && h.name.toLowerCase() === 'set-cookie' && typeof h.value === 'string'
      );

      if (setCookies.length === 0) return;

      const jar = await jars.get(cid);
      let changed = false;

      for (const h of setCookies) {
        const res = jar.storeFromHeader(h.value, details.url);
        if (res === 'stored' || res === 'deleted') {
          changed = true;
        }
      }

      if (changed) {
        jars.save(cid);
        try {
          const origin = new URL(details.url).origin;
          jars.addOrigin(cid, origin);
        } catch {
          // ignore URL parsing error
        }
        await rules.refreshContainer(cid);
      }
    },

    async onBeforeRequest(details) {
      if (!details || typeof details.tabId !== 'number' || details.tabId < 0) {
        return;
      }

      const cid = await tabmap.get(details.tabId);
      if (!cid) return;

      let host;
      try {
        host = new URL(details.url).hostname.toLowerCase();
      } catch {
        return;
      }
      if (!host) return;

      const map = await getKnownHostsMap();
      const hosts = Array.isArray(map[cid]) ? [...map[cid]] : [];

      if (!hosts.includes(host)) {
        hosts.push(host);
        map[cid] = hosts;
        await storage.setSession({ [KEY_KNOWNHOSTS]: map });
        await rules.refreshTab(details.tabId);
      }
    },
  };
}

