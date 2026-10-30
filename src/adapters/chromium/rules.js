// src/adapters/chromium/rules.js
import { buildTabRules, replaceTabRulesPayload } from './dnr.js';
import { MAX_HOSTS_PER_TAB } from '../../core/constants.js';

const KEY_TABRULES = 'ac.tabRules';
const KEY_RULESEQ = 'ac.ruleSeq';
const KEY_KNOWNHOSTS = 'ac.knownHosts';

/**
 * Manages DNR session rules per tab.
 *
 * @param {object} api browser / chrome API
 * @param {ReturnType<import('../../core/storage.js').makeStorage>} storage
 * @param {ReturnType<import('./tabmap.js').makeTabmap>} tabmap
 * @param {ReturnType<import('./jars.js').makeJars>} jars
 */
export function makeRules(api, storage, tabmap, jars) {
  // In-memory serialization locks per tabId
  const tabLocks = new Map(); // tabId -> Promise<void>
  let inMemoryRuleSeq = null;

  async function getTabRules() {
    const data = await storage.getSession(KEY_TABRULES);
    return { ...(data[KEY_TABRULES] || {}) };
  }

  async function setTabRules(map) {
    await storage.setSession({ [KEY_TABRULES]: map });
  }

  async function getRuleSeq() {
    if (inMemoryRuleSeq !== null) return inMemoryRuleSeq;
    const data = await storage.getSession(KEY_RULESEQ);
    inMemoryRuleSeq = Number(data[KEY_RULESEQ] || 1);
    return inMemoryRuleSeq;
  }

  async function setRuleSeq(nextSeq) {
    inMemoryRuleSeq = nextSeq;
    await storage.setSession({ [KEY_RULESEQ]: nextSeq });
  }

  async function getKnownHosts(cid) {
    // Read from local (persisted) — not session
    const data = await storage.getLocal(KEY_KNOWNHOSTS);
    const map = data[KEY_KNOWNHOSTS] || {};
    return map[cid] || [];
  }

  async function doRefreshTab(tabId) {
    const cid = await tabmap.get(tabId);
    if (!cid) {
      await doRemoveTab(tabId);
      return;
    }

    const jar = await jars.get(cid);
    const known = await getKnownHosts(cid);

    // Collect unique hosts from jar cookies + knownHosts
    const domainSet = new Set();
    for (const c of jar.toJSON()) {
      if (c.domain) domainSet.add(c.domain.toLowerCase());
    }
    for (const h of known) {
      if (h) domainSet.add(h.toLowerCase());
    }

    const hostList = Array.from(domainSet).slice(0, MAX_HOSTS_PER_TAB);
    const hostsData = hostList.map((h) => ({
      host: h,
      first: jar.headerForHost(h, { context: 'same-site' }),
      third: jar.headerForHost(h, { context: 'cross-site-subresource' }),
    }));

    const tabRulesMap = await getTabRules();
    const oldRuleIds = tabRulesMap[String(tabId)] || [];

    const currentSeq = await getRuleSeq();
    const { rules, ruleIds, nextRuleId } = buildTabRules({
      tabId,
      firstRuleId: currentSeq,
      hosts: hostsData,
    });

    const payload = replaceTabRulesPayload(oldRuleIds, rules);
    await api.declarativeNetRequest.updateSessionRules(payload);

    tabRulesMap[String(tabId)] = ruleIds;
    await setTabRules(tabRulesMap);
    await setRuleSeq(nextRuleId);
  }

  async function doRemoveTab(tabId) {
    const tabRulesMap = await getTabRules();
    const oldRuleIds = tabRulesMap[String(tabId)] || [];
    if (oldRuleIds.length > 0) {
      await api.declarativeNetRequest.updateSessionRules({
        removeRuleIds: oldRuleIds,
      });
      delete tabRulesMap[String(tabId)];
      await setTabRules(tabRulesMap);
    }
  }

  let globalLock = Promise.resolve();

  function serializeRuleCall(tabId, fn) {
    const next = globalLock
      .then(fn)
      .catch((err) => {
        globalThis.__acErrors = globalThis.__acErrors || [];
        globalThis.__acErrors.push({ tabId, message: err?.message, stack: err?.stack });
        console.error(`Error in serialized rule operation for tab ${tabId}:`, err);
        throw err;
      });
    globalLock = next.catch(() => {});
    return next;
  }

  return {
    async refreshTab(tabId) {
      return serializeRuleCall(tabId, () => doRefreshTab(tabId));
    },

    async refreshContainer(cid) {
      const tabs = await tabmap.tabsOf(cid);
      for (const tid of tabs) {
        await serializeRuleCall(tid, () => doRefreshTab(tid));
      }
    },

    async removeTab(tabId) {
      return serializeRuleCall(tabId, () => doRemoveTab(tabId));
    },

    async removeAll() {
      return serializeRuleCall('all', async () => {
        const existingRules = await api.declarativeNetRequest.getSessionRules();
        if (existingRules.length > 0) {
          await api.declarativeNetRequest.updateSessionRules({
            removeRuleIds: existingRules.map((r) => r.id),
          });
        }
        await setTabRules({});
        await setRuleSeq(1);
      });
    },
  };
}
