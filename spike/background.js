// spike/background.js - Comprehensive spike test harness for Brave
const api = chrome;
const log = [];
let seq = 1000;

// Track tab bindings for automatic handling
const boundTabs = new Map(); // tabId -> { host, cookieValue, jarCookies: Map }
const s06Latencies = [];
let autoCaptureEnabled = false;
let openerInheritEnabled = false;

self.spike = {
  log,
  boundTabs,
  s06Latencies,

  clearLog() {
    log.length = 0;
    s06Latencies.length = 0;
  },

  setAutoCapture(val) {
    autoCaptureEnabled = val;
  },

  setOpenerInherit(val) {
    openerInheritEnabled = val;
  },

  /** S-01/S-02/S-03: bind a tab so requests to `host` carry `cookieValue`. */
  async bindTab(tabId, host, cookieValue) {
    boundTabs.set(tabId, { host, cookieValue, jarCookies: new Map() });
    const types = ['main_frame', 'sub_frame', 'xmlhttprequest', 'script', 'image', 'websocket', 'other'];
    const base = {
      id: seq++,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [{ header: 'cookie', operation: 'remove' }],
        responseHeaders: [{ header: 'set-cookie', operation: 'remove' }],
      },
      condition: { tabIds: [tabId], resourceTypes: types },
    };
    const set = {
      id: seq++,
      priority: 11,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [{ header: 'cookie', operation: 'set', value: cookieValue }],
        responseHeaders: [{ header: 'set-cookie', operation: 'remove' }],
      },
      condition: { tabIds: [tabId], requestDomains: [host], resourceTypes: types },
    };
    const t0 = performance.now();
    const rulesToAdd = cookieValue ? [base, set] : [base];
    await api.declarativeNetRequest.updateSessionRules({ addRules: rulesToAdd });
    return { ms: performance.now() - t0, ids: rulesToAdd.map((r) => r.id) };
  },

  async clearRules() {
    boundTabs.clear();
    const rules = await api.declarativeNetRequest.getSessionRules();
    await api.declarativeNetRequest.updateSessionRules({ removeRuleIds: rules.map((r) => r.id) });
    return rules.length;
  },

  /** S-10: add n trivial rules, report success and time. */
  async capacity(n) {
    const rules = Array.from({ length: n }, () => ({
      id: seq++,
      priority: 1,
      action: { type: 'modifyHeaders', requestHeaders: [{ header: 'x-spike', operation: 'set', value: '1' }] },
      condition: { tabIds: [999999], resourceTypes: ['xmlhttprequest'] },
    }));
    const t0 = performance.now();
    try {
      await api.declarativeNetRequest.updateSessionRules({ addRules: rules });
      const ms = performance.now() - t0;
      // Clean up the added capacity rules
      await api.declarativeNetRequest.updateSessionRules({ removeRuleIds: rules.map((r) => r.id) });
      return { ok: true, n, ms };
    } catch (e) {
      return { ok: false, n, error: String(e) };
    }
  },

  // Helpers for cookies
  async setRealCookie(url, name, value) {
    return await api.cookies.set({ url, name, value });
  },

  async getRealCookies(url) {
    return await api.cookies.getAll({ url });
  },

  async clearAllRealCookies() {
    const all = await api.cookies.getAll({});
    for (const c of all) {
      const proto = c.secure ? 'https:' : 'http:';
      await api.cookies.remove({ url: `${proto}//${c.domain.replace(/^\./, '')}${c.path}`, name: c.name });
    }
    return all.length;
  },

  // Helpers for tab groups
  async createGroup(tabIds, title, color) {
    const groupId = await api.tabs.group({ tabIds });
    await api.tabGroups.update(groupId, { title, color });
    return groupId;
  },

  async queryGroups() {
    return await api.tabGroups.query({});
  },
};

// S-05 & S-06: capture Set-Cookie in onHeadersReceived
api.webRequest.onHeadersReceived.addListener(
  (d) => {
    const sc = (d.responseHeaders || []).filter((h) => h.name.toLowerCase() === 'set-cookie');
    log.push({ t: Date.now(), url: d.url, tabId: d.tabId, status: d.statusCode, setCookieCount: sc.length });

    if (autoCaptureEnabled && sc.length > 0 && boundTabs.has(d.tabId)) {
      const binding = boundTabs.get(d.tabId);
      // Parse cookie names and values
      for (const h of sc) {
        const parts = h.value.split(';')[0].split('=');
        if (parts.length >= 2) {
          binding.jarCookies.set(parts[0].trim(), parts.slice(1).join('=').trim());
        }
      }
      const cookieHeader = Array.from(binding.jarCookies.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
      binding.cookieValue = cookieHeader;

      // Update session rule asynchronously and measure latency
      const t0 = performance.now();
      const types = ['main_frame', 'sub_frame', 'xmlhttprequest', 'script', 'image', 'websocket', 'other'];
      const setRule = {
        id: seq++,
        priority: 11,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [{ header: 'cookie', operation: 'set', value: cookieHeader }],
          responseHeaders: [{ header: 'set-cookie', operation: 'remove' }],
        },
        condition: { tabIds: [d.tabId], requestDomains: [binding.host], resourceTypes: types },
      };
      api.declarativeNetRequest.updateSessionRules({ addRules: [setRule] }).then(() => {
        s06Latencies.push(performance.now() - t0);
      });
    }
  },
  { urls: ['<all_urls>'] },
  ['responseHeaders', 'extraHeaders']
);

// S-08: inject a marker into MAIN world as early as possible.
api.webNavigation.onCommitted.addListener((d) => {
  api.scripting.executeScript({
    target: { tabId: d.tabId, frameIds: [d.frameId] },
    world: 'MAIN',
    injectImmediately: true,
    func: () => {
      window.__acShim = { version: 'spike' };
    },
  }).catch((e) => log.push({ err: String(e) }));
});

// S-09: opener tab inheritance
api.tabs.onCreated.addListener(async (tab) => {
  if (openerInheritEnabled && tab.openerTabId && boundTabs.has(tab.openerTabId)) {
    const parentBinding = boundTabs.get(tab.openerTabId);
    await self.spike.bindTab(tab.id, parentBinding.host, parentBinding.cookieValue);
  }
});
