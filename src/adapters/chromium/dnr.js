// src/adapters/chromium/dnr.js   Pure rule builder. No browser APIs.
// Binds ONE tab to ONE container's cookies using declarativeNetRequest SESSION
// rules (the tabIds condition is only valid in session rules).

export const RESOURCE_TYPES = [
  'main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font',
  'object', 'xmlhttprequest', 'ping', 'media', 'websocket', 'other',
];
export const PRIORITY_BASE = 1;   // strip real cookies + Set-Cookie for the tab
export const PRIORITY_HOST = 10;  // + number of host labels (more specific wins)

const labels = (h) => h.split('.').length;

/**
 * @param {{ tabId:number, firstRuleId:number,
 *           hosts: Array<{host:string, first:string, third:string}> }} p
 *   hosts[].first = Cookie header for first-party requests to that host
 *   hosts[].third = Cookie header for third-party requests (SameSite=None only)
 * @returns {{ rules: object[], ruleIds: number[], nextRuleId: number }}
 */
export function buildTabRules({ tabId, firstRuleId, hosts }) {
  let id = firstRuleId;
  const rules = [];
  const stripResponse = [{ header: 'set-cookie', operation: 'remove' }];

  rules.push({
    id: id++, priority: PRIORITY_BASE,
    action: {
      type: 'modifyHeaders',
      requestHeaders: [{ header: 'cookie', operation: 'remove' }],
      responseHeaders: stripResponse,
    },
    condition: { tabIds: [tabId], resourceTypes: RESOURCE_TYPES },
  });

  for (const h of hosts) {
    const host = h.host.toLowerCase();
    for (const [domainType, value] of [['firstParty', h.first], ['thirdParty', h.third]]) {
      if (!value) continue; // nothing to send: the base rule already strips
      rules.push({
        id: id++, priority: PRIORITY_HOST + labels(host),
        action: {
          type: 'modifyHeaders',
          requestHeaders: [{ header: 'cookie', operation: 'set', value }],
          responseHeaders: stripResponse, // defensive duplicate, see spike S-03
        },
        condition: { tabIds: [tabId], requestDomains: [host], domainType, resourceTypes: RESOURCE_TYPES },
      });
    }
  }
  return { rules, ruleIds: rules.map((r) => r.id), nextRuleId: id };
}

/** Argument object for chrome.declarativeNetRequest.updateSessionRules */
export function replaceTabRulesPayload(oldRuleIds, newRules) {
  return { removeRuleIds: oldRuleIds, addRules: newRules };
}

