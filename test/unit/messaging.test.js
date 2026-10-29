// test/unit/messaging.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRouter } from '../../src/core/messaging.js';
import { AcError } from '../../src/core/errors.js';

const EXT_ID = 'testextensionid123';
const EXT_ORIGIN = `chrome-extension://${EXT_ID}`;

const uiSender = {
  id: EXT_ID,
  url: `${EXT_ORIGIN}/popup/popup.html`,
};

const bridgeSender = {
  id: EXT_ID,
  url: 'https://example.com/',
  tab: { id: 42, url: 'https://example.com/' },
};

const untrustedSender = {
  url: 'https://malicious.example.com/',
};

test('1. unknown message type returns BAD_REQUEST', async () => {
  const router = makeRouter({}, { extensionId: EXT_ID });
  const res = await router({ type: 'unknown.action' }, uiSender);
  assert.equal(res.ok, false);
  assert.equal(res.error.code, 'BAD_REQUEST');
});

test('2. invalid message payload shape returns BAD_REQUEST', async () => {
  const router = makeRouter({}, { extensionId: EXT_ID });
  const r1 = await router(null, uiSender);
  assert.equal(r1.ok, false);
  assert.equal(r1.error.code, 'BAD_REQUEST');

  const r2 = await router('not an object', uiSender);
  assert.equal(r2.ok, false);
  assert.equal(r2.error.code, 'BAD_REQUEST');

  const r3 = await router({}, uiSender);
  assert.equal(r3.ok, false);
  assert.equal(r3.error.code, 'BAD_REQUEST');
});

test('3. UI-only message type enforces UI sender', async () => {
  const handlers = {
    'containers.list': async () => ({ containers: [] }),
  };
  const router = makeRouter(handlers, { extensionId: EXT_ID });

  // From UI sender -> ok
  const uiRes = await router({ type: 'containers.list' }, uiSender);
  assert.equal(uiRes.ok, true);
  assert.deepEqual(uiRes.data, { containers: [] });

  // From bridge sender -> FORBIDDEN_SENDER
  const bridgeRes = await router({ type: 'containers.list' }, bridgeSender);
  assert.equal(bridgeRes.ok, false);
  assert.equal(bridgeRes.error.code, 'FORBIDDEN_SENDER');

  // From untrusted sender -> FORBIDDEN_SENDER
  const badRes = await router({ type: 'containers.list' }, untrustedSender);
  assert.equal(badRes.ok, false);
  assert.equal(badRes.error.code, 'FORBIDDEN_SENDER');
});

test('4. BRIDGE-only message type enforces content script sender', async () => {
  const handlers = {
    'shim.snapshot': async (msg, sender) => ({ ns: 'c_test', tabId: sender.tab.id }),
  };
  const router = makeRouter(handlers, { extensionId: EXT_ID });

  // From bridge sender -> ok
  const bridgeRes = await router({ type: 'shim.snapshot', url: 'https://example.com' }, bridgeSender);
  assert.equal(bridgeRes.ok, true);
  assert.equal(bridgeRes.data.tabId, 42);

  // From UI sender -> FORBIDDEN_SENDER
  const uiRes = await router({ type: 'shim.snapshot' }, uiSender);
  assert.equal(uiRes.ok, false);
  assert.equal(uiRes.error.code, 'FORBIDDEN_SENDER');
});

test('5. handler AcError returns typed error code without swallowing message', async () => {
  const handlers = {
    'containers.create': async () => {
      throw new AcError('NAME_TAKEN', 'Name is already in use');
    },
  };
  const router = makeRouter(handlers, { extensionId: EXT_ID });
  const res = await router({ type: 'containers.create', name: 'Work' }, uiSender);
  assert.equal(res.ok, false);
  assert.equal(res.error.code, 'NAME_TAKEN');
  assert.equal(res.error.message, 'Name is already in use');
});

test('6. unexpected handler exception returns INTERNAL without leaking details', async () => {
  const handlers = {
    'danger.crash': async () => {
      throw new TypeError('Secret sensitive path /etc/passwd exploded');
    },
  };
  const router = makeRouter(handlers, { extensionId: EXT_ID });
  const res = await router({ type: 'danger.crash' }, uiSender);
  assert.equal(res.ok, false);
  assert.equal(res.error.code, 'INTERNAL');
  assert.equal(res.error.message, 'Internal error');
  assert.equal(res.stack, undefined);
  assert.ok(!JSON.stringify(res).includes('/etc/passwd'));
});

test('7. router never throws and always returns valid response shape', async () => {
  const router = makeRouter({
    'test.void': async () => undefined,
  }, { extensionId: EXT_ID });

  const res = await router({ type: 'test.void' }, uiSender);
  assert.equal(res.ok, true);
  assert.deepEqual(res.data, {});
});

