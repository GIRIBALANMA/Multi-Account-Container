// src/background.js
import { makeStorage } from './core/storage.js';
import { makeRegistry } from './core/registry.js';
import { makeRouter } from './core/messaging.js';
import { createAdapter } from './core/adapter.js';
import { AcError } from './core/errors.js';
import { makeTabmap } from './adapters/chromium/tabmap.js';
import { makeGroups } from './adapters/chromium/groups.js';
import { makeJars } from './adapters/chromium/jars.js';
import { makeRules } from './adapters/chromium/rules.js';
import { makeObserver } from './adapters/chromium/observe.js';
import { makeEnsureReady, setupBindingListeners } from './adapters/chromium/startup.js';
import { installShim } from './page/shim-main.js';
import { ICON_EMOJI, COLOR_HEX } from './core/constants.js';

const api = typeof browser !== 'undefined' ? browser : chrome;

// Initialize components (R7, R8)
const storage = makeStorage(api);
const registry = makeRegistry(storage);
const tabmap = makeTabmap(storage);
const groups = makeGroups(api, storage, registry);
const jars = makeJars(storage);
const rules = makeRules(api, storage, tabmap, jars);
const adapter = createAdapter(api, { registry, storage, tabmap, groups, jars, rules });
const observer = makeObserver(api, { tabmap, jars, rules, storage });
const ensureReady = makeEnsureReady(storage, adapter);

const DEFAULT_SETTINGS = {
  persistSessionCookies: true,
  strictCache: false,
  blockServiceWorkers: true,
  useTabGroups: false, // Default to FALSE: avoids group headers in vertical tabs
  showInPageIndicator: true, // Color accent bar and on-hover pill
  prefixTabTitle: true,
};

// Define message handlers (Section 20)
const handlers = {
  'containers.list': async () => {
    await ensureReady();
    const list = await registry.list();
    const withCounts = await Promise.all(
      list.map(async (c) => {
        const tabs = await tabmap.tabsOf(c.id);
        return { ...c, tabCount: tabs.length, tabIds: tabs };
      })
    );
    return { containers: withCounts };
  },

  'containers.create': async (msg) => {
    await ensureReady();
    const c = await registry.create(msg);
    await adapter.onContainerCreated(c);
    syncContextMenus();
    api.runtime.sendMessage({ type: 'containers.changed' }).catch(() => {});
    return { container: c };
  },

  'containers.update': async (msg) => {
    await ensureReady();
    const c = await registry.update(msg.id, msg);
    await adapter.onContainerUpdated(c);
    syncContextMenus();
    api.runtime.sendMessage({ type: 'containers.changed' }).catch(() => {});
    return { container: c };
  },

  'containers.delete': async (msg) => {
    await ensureReady();
    await adapter.onContainerDeleted(msg.id);
    syncContextMenus();
    api.runtime.sendMessage({ type: 'containers.changed' }).catch(() => {});
    return {};
  },

  'containers.clearData': async (msg) => {
    await ensureReady();
    await adapter.clearData(msg.id);
    return {};
  },

  'tab.open': async (msg) => {
    await ensureReady();
    const tabId = await adapter.openTab(msg.containerId, msg.url, msg.windowId);
    return { tabId };
  },

  'tab.move': async (msg) => {
    await ensureReady();
    await adapter.moveTab(msg.tabId, msg.containerId || null);
    return {};
  },

  'tab.focus': async (msg) => {
    if (msg.tabId) {
      try {
        await api.tabs.update(msg.tabId, { active: true });
        const tab = await api.tabs.get(msg.tabId).catch(() => null);
        if (tab?.windowId && api.windows?.update) {
          await api.windows.update(tab.windowId, { focused: true }).catch(() => {});
        }
      } catch {}
    }
    return {};
  },

  'tab.info': async (msg, sender) => {
    await ensureReady();
    let tabId = msg.tabId;
    if (!tabId && sender?.tab) tabId = sender.tab.id;
    if (!tabId && api.tabs?.query) {
      const [active] = await api.tabs.query({ active: true, currentWindow: true });
      tabId = active?.id;
    }
    const containerId = tabId ? await adapter.getContainerOfTab(tabId) : null;
    return { containerId };
  },

  'settings.get': async () => {
    const data = await storage.getLocal('ac.settings');
    return { settings: data['ac.settings'] || DEFAULT_SETTINGS };
  },

  'settings.set': async (msg) => {
    const data = await storage.getLocal('ac.settings');
    const current = data['ac.settings'] || DEFAULT_SETTINGS;
    const updated = { ...current, ...(msg.patch || {}) };
    await storage.setLocal({ 'ac.settings': updated });
    if (updated.useTabGroups === false) {
      await syncUngroupTabs();
    }
    return { settings: updated };
  },

  'shim.snapshot': async (msg, sender) => {
    await ensureReady();
    if (!sender?.tab) {
      throw new AcError('FORBIDDEN_SENDER', 'Not from a tab');
    }
    let cid = await tabmap.get(sender.tab.id);
    if (!cid && msg?.restoredCid) {
      const containerCheck = await registry.get(msg.restoredCid);
      if (containerCheck) {
        cid = containerCheck.id;
        await tabmap.bind(sender.tab.id, cid);
        await rules.refreshTab(sender.tab.id);
        const sData = await storage.getLocal('ac.settings');
        const useTabGroups = sData ? (sData['ac.settings']?.useTabGroups === true) : false;
        if (useTabGroups && sender.tab.windowId) {
          try {
            await groups.ensureGroup(sender.tab.windowId, containerCheck, sender.tab.id);
          } catch {}
        }
        // No reload here — recovery already handles blank/error tabs on startup
      }
    }
    if (!cid) {
      throw new AcError('UNBOUND_TAB', 'Tab is not bound to a container');
    }
    const jar = await jars.get(cid);
    const cookie = jar.documentCookie(msg.url || sender.tab.url || '');
    const container = await registry.get(cid);
    const sData = await storage.getLocal('ac.settings');
    const settings = sData['ac.settings'] || DEFAULT_SETTINGS;

    await updateTabBadge(sender.tab.id, cid);

    return {
      ns: cid,
      cookie,
      flags: {
        blockServiceWorkers: !!settings.blockServiceWorkers,
        showInPageIndicator: settings.showInPageIndicator !== false,
      },
      container: container
        ? {
            id: container.id,
            name: container.name,
            color: container.color,
            colorHex: COLOR_HEX[container.color] || '#3b82f6',
            icon: container.icon,
            iconEmoji: ICON_EMOJI[container.icon] || '💼',
          }
        : null,
    };
  },

  'shim.cookieSet': async (msg, sender) => {
    await ensureReady();
    if (!sender?.tab) {
      throw new AcError('FORBIDDEN_SENDER', 'Not from a tab');
    }
    const cid = await tabmap.get(sender.tab.id);
    if (!cid) {
      throw new AcError('UNBOUND_TAB', 'Tab is not bound to a container');
    }
    const jar = await jars.get(cid);
    const result = jar.setFromDocument(msg.value || '', msg.url || sender.tab.url || '');
    if (result === 'stored' || result === 'deleted') {
      jars.save(cid);
      await rules.refreshContainer(cid);
    }
    return { result };
  },
};

const extensionId = api.runtime?.id;
const router = makeRouter(handlers, { extensionId });

// R9: Register ALL listeners synchronously at the top level
api.runtime?.onMessage?.addListener((msg, sender, sendResponse) => {
  router(msg, sender).then(sendResponse);
  return true; // async reply
});

// webRequest observers for Set-Cookie capture and host tracking
if (api.webRequest?.onHeadersReceived) {
  api.webRequest.onHeadersReceived.addListener(
    (details) => observer.onHeadersReceived(details),
    { urls: ['<all_urls>'] },
    ['responseHeaders', 'extraHeaders']
  );
}

if (api.webRequest?.onBeforeRequest) {
  api.webRequest.onBeforeRequest.addListener(
    (details) => observer.onBeforeRequest(details),
    { urls: ['<all_urls>'] }
  );
}

// Binding listeners for tabs and tabGroups
setupBindingListeners(api, {
  registry,
  tabmap,
  groups,
  rules,
  jars,
  ensureReady,
});

// Pre-navigation guard: ensure restored/opened tabs have DNR rules BEFORE requests begin
if (api.webNavigation?.onBeforeNavigate) {
  api.webNavigation.onBeforeNavigate.addListener(async (details) => {
    if (!details || details.frameId !== 0 || typeof details.tabId !== 'number' || details.tabId < 0) return;
    await ensureReady();
    let cid = await tabmap.get(details.tabId);
    if (!cid) {
      try {
        const tab = await api.tabs.get(details.tabId);
        if (tab.groupId && tab.groupId !== -1) {
          cid = await groups.containerForGroup(tab.groupId);
          if (cid) {
            await tabmap.bind(details.tabId, cid);
            await rules.refreshTab(details.tabId);
          }
        } else if (tab.title) {
          const containers = await registry.list();
          const match = containers.find(
            (c) => tab.title.startsWith(`[${c.name}]`) || tab.title.includes(`[${c.name}]`)
          );
          if (match) {
            await tabmap.bind(details.tabId, match.id);
            await rules.refreshTab(details.tabId);
          }
        }
      } catch {}
    }
  });
}

// Shim injection on webNavigation.onCommitted (Section 21.8)
if (api.webNavigation?.onCommitted) {
  api.webNavigation.onCommitted.addListener(async (details) => {
    if (!details || typeof details.tabId !== 'number' || details.tabId < 0) return;
    const cid = await tabmap.get(details.tabId);
    if (!cid) return;
    const jar = await jars.get(cid);
    try {
      await api.scripting?.executeScript?.({
        target: { tabId: details.tabId, frameIds: [details.frameId] },
        world: 'MAIN',
        injectImmediately: true,
        func: installShim,
        args: [
          {
            ns: cid,
            cookie: jar.documentCookie(details.url),
            url: details.url,
            blockServiceWorkers: true,
          },
        ],
      });
    } catch {}
  });
}

async function ensureMainShimRegistered() {
  if (api.scripting?.registerContentScripts) {
    try {
      const existing = await api.scripting.getRegisteredContentScripts({ ids: ['ac-shim-main'] }).catch(() => []);
      if (!existing || existing.length === 0) {
        await api.scripting.registerContentScripts([
          {
            id: 'ac-shim-main',
            matches: ['<all_urls>'],
            world: 'MAIN',
            runAt: 'document_start',
            allFrames: true,
            js: ['shim-main.js'],
          },
        ]);
      }
    } catch (e) {
      console.warn('Could not register MAIN world content script:', e);
    }
  }
}

async function syncContextMenus() {
  if (!api.contextMenus?.create) return;
  try {
    const containers = await registry.list();
    api.contextMenus.removeAll(() => {
      if (!containers || containers.length === 0) return;
      api.contextMenus.create({
        id: 'ac-root',
        title: 'Open in container',
        contexts: ['page', 'link'],
      });
      for (const c of containers) {
        api.contextMenus.create({
          id: `ac-c-${c.id}`,
          parentId: 'ac-root',
          title: `${ICON_EMOJI[c.icon] || '⚪'} ${c.name}`,
          contexts: ['page', 'link'],
        });
      }
    });
  } catch {}
}

api.contextMenus?.onClicked?.addListener(async (info, tab) => {
  if (!info.menuItemId || !String(info.menuItemId).startsWith('ac-c-')) return;
  const containerId = String(info.menuItemId).slice(5);
  const targetUrl = info.linkUrl || info.pageUrl || tab?.url;
  if (targetUrl && containerId) {
    await adapter.openTab(containerId, targetUrl, tab?.windowId);
  }
});

async function updateTabBadge(tabId, cid) {
  if (!api.action?.setBadgeText) return;
  if (!cid) {
    await api.action.setBadgeText({ tabId, text: '' }).catch(() => {});
    return;
  }
  const container = await registry.get(cid);
  if (!container) {
    await api.action.setBadgeText({ tabId, text: '' }).catch(() => {});
    return;
  }
  const text = container.name ? container.name.slice(0, 3).toUpperCase() : '●';
  const color = COLOR_HEX[container.color] || '#3b82f6';
  await api.action.setBadgeText({ tabId, text }).catch(() => {});
  if (api.action.setBadgeBackgroundColor) {
    await api.action.setBadgeBackgroundColor({ tabId, color }).catch(() => {});
  }
}

async function initSettings() {
  const sData = await storage.getLocal('ac.settings');
  if (!sData || !sData['ac.settings']) {
    await storage.setLocal({ 'ac.settings': DEFAULT_SETTINGS });
  } else {
    const current = sData['ac.settings'];
    if (current.useTabGroups !== false) {
      current.useTabGroups = false;
      await storage.setLocal({ 'ac.settings': current });
    }
  }
}

async function syncUngroupTabs() {
  if (!api.tabs?.ungroup) return;
  try {
    const sData = await storage.getLocal('ac.settings');
    const settings = sData['ac.settings'] || DEFAULT_SETTINGS;
    if (settings.useTabGroups === true) return; // Only skip if user explicitly turned groups ON

    const containers = await registry.list();
    const containerTitles = new Set(containers.map((c) => titleFor(c)));

    const tabs = await api.tabs.query({});
    const toUngroup = [];

    const groupContainerMap = new Map();
    if (api.tabGroups?.query) {
      const allGroups = await api.tabGroups.query({}).catch(() => []);
      for (const g of allGroups) {
        if (containerTitles.has(g.title)) {
          groupContainerMap.set(g.id, true);
        }
      }
    }

    for (const t of tabs) {
      if (t.groupId && t.groupId !== -1) {
        const cid = await tabmap.get(t.id);
        if (cid || groupContainerMap.has(t.groupId)) {
          toUngroup.push(t.id);
        }
      }
    }
    if (toUngroup.length > 0) {
      await api.tabs.ungroup(toUngroup);
    }
  } catch {}
}

api.tabs?.onActivated?.addListener(async (activeInfo) => {
  await ensureReady();
  const cid = await tabmap.get(activeInfo.tabId);
  await updateTabBadge(activeInfo.tabId, cid);
});

// Lifecycle events (Section 9.6, Section 21.1)
// Defensively run ensureReady on service worker wake
ensureReady()
  .then(initSettings)
  .then(ensureMainShimRegistered)
  .then(syncContextMenus)
  .then(syncUngroupTabs)
  .catch(console.error);

api.runtime?.onStartup?.addListener(() => {
  // On browser startup, chrome.storage.session is wiped.
  // Force ac.ready = false so ensureReady() always runs adapter.recover().
  storage.setSession({ 'ac.ready': false }).catch(() => {}).finally(() => {
    ensureReady()
      .then(initSettings)
      .then(ensureMainShimRegistered)
      .then(syncContextMenus)
      .then(syncUngroupTabs)
      .catch(console.error);
  });
});

api.runtime?.onInstalled?.addListener(async () => {
  ensureReady()
    .then(initSettings)
    .then(ensureMainShimRegistered)
    .then(syncContextMenus)
    .then(syncUngroupTabs)
    .catch(console.error);
});
