// test/unit/dnr.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTabRules, replaceTabRulesPayload, PRIORITY_BASE } from '../../src/adapters/chromium/dnr.js';
import { CookieJar } from '../../src/adapters/chromium/cookiejar.js';

test('base rule always present, scoped to the tab', () => {
  const { rules, ruleIds, nextRuleId } = buildTabRules({ tabId: 7, firstRuleId: 100, hosts: [] });
  assert.equal(rules.length, 1);
  assert.equal(rules[0].priority, PRIORITY_BASE);
  assert.deepEqual(rules[0].condition.tabIds, [7]);
  assert.deepEqual(rules[0].action.requestHeaders, [{ header: 'cookie', operation: 'remove' }]);
  assert.deepEqual(ruleIds, [100]); assert.equal(nextRuleId, 101);
});

test('host rules: unique ids, specificity priority, skip empty values', () => {
  const { rules, ruleIds } = buildTabRules({
    tabId: 3, firstRuleId: 10,
    hosts: [
      { host: 'example.com', first: 'a=1', third: '' },
      { host: 'app.example.com', first: 'a=1; b=2', third: 'n=1' },
    ],
  });
  assert.equal(new Set(ruleIds).size, ruleIds.length);
  assert.equal(rules.length, 1 + 1 + 2);
  const byHost = rules.filter((r) => r.condition.requestDomains);
  const p = (h) => byHost.find((r) => r.condition.requestDomains[0] === h).priority;
  assert.ok(p('app.example.com') > p('example.com'));
  const setVals = byHost.map((r) => r.action.requestHeaders[0].value);
  assert.ok(setVals.includes('a=1; b=2') && setVals.includes('n=1') && setVals.includes('a=1'));
  assert.ok(byHost.every((r) => r.action.requestHeaders[0].operation === 'set'));
  assert.ok(rules.every((r) => r.condition.tabIds[0] === 3));
});

test('jar -> rules end to end (two containers, same host, different values)', () => {
  const mk = (user) => {
    const jar = new CookieJar();
    jar.storeFromHeader(`sid=${user}; Path=/; HttpOnly`, 'https://github.com/', 1);
    return buildTabRules({
      tabId: user === 'alice' ? 1 : 2, firstRuleId: 1,
      hosts: [{ host: 'github.com', first: jar.headerForHost('github.com', { now: 2 }), third: '' }],
    }).rules;
  };
  const a = mk('alice'); const b = mk('bob');
  assert.equal(a[1].action.requestHeaders[0].value, 'sid=alice');
  assert.equal(b[1].action.requestHeaders[0].value, 'sid=bob');
  assert.deepEqual(a[1].condition.tabIds, [1]); assert.deepEqual(b[1].condition.tabIds, [2]);
});

test('replace payload shape', () => {
  assert.deepEqual(replaceTabRulesPayload([1, 2], [{ id: 3 }]), { removeRuleIds: [1, 2], addRules: [{ id: 3 }] });
});

