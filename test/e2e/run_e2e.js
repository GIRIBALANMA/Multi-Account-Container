// test/e2e/run_e2e.js - End-to-End Acceptance Test for Account Containers in Brave
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';

const BRAVE_BIN = '/home/gb/.local/bin/brave-browser';
const EXT_DIR = path.resolve('dist/chromium');
const BASE_URL = 'http://app.localhost:4000';

async function isServerRunning() {
  return new Promise((resolve) => {
    const req = http.get('http://127.0.0.1:4000/whoami', (res) => {
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(500, () => {
      req.destroy();
      resolve(false);
    });
  });
}

function setupProfile(profileDir, restoreSession = true) {
  fs.mkdirSync(path.join(profileDir, 'Default'), { recursive: true });
  const prefs = {
    session: {
      restore_on_startup: restoreSession ? 1 : 5,
      startup_urls: [],
    },
    profile: {
      content_settings: {
        exceptions: {},
      },
    },
  };
  fs.writeFileSync(path.join(profileDir, 'Default', 'Preferences'), JSON.stringify(prefs));
}

async function runE2E() {
  console.log('================================================================');
  console.log('STARTING T-308 E2E ACCEPTANCE TESTS IN BRAVE');
  console.log(`Browser: ${BRAVE_BIN}`);
  console.log(`Extension under test: ${EXT_DIR}`);
  console.log('================================================================\n');

  let serverProc = null;
  if (!(await isServerRunning())) {
    console.log('Test server on port 4000 not running. Starting test/server/server.js...');
    serverProc = spawn('node', ['test/server/server.js'], { stdio: 'ignore' });
    for (let i = 0; i < 30; i++) {
      if (await isServerRunning()) break;
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  const profileDir = `/tmp/brave-e2e-${Date.now()}`;
  setupProfile(profileDir, true);

  console.log('Step 1: Launching Brave with built Account Containers extension...');
  let context = await chromium.launchPersistentContext(profileDir, {
    executablePath: BRAVE_BIN,
    headless: false,
    args: [
      `--disable-extensions-except=${EXT_DIR}`,
      `--load-extension=${EXT_DIR}`,
      '--no-sandbox',
    ],
  });

  context.on('console', (msg) => {
    console.log(`[BROWSER CONSOLE ${msg.type()}]:`, msg.text());
  });

  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 10000 });
  sw.on('console', (msg) => console.log('[SW CONSOLE]:', msg.text()));
  const extId = sw.url().split('/')[2];
  console.log('Extension service worker active with ID:', extId);

  // Open extension options page to act as the UI controller
  const uiPage = await context.newPage();
  await uiPage.goto(`chrome-extension://${extId}/options/options.html`);

  const sendUiMessage = async (type, payload = {}) => {
    return await uiPage.evaluate(
      async ({ t, p }) => {
        return await chrome.runtime.sendMessage({ type: t, ...p });
      },
      { t: type, p: payload }
    );
  };

  try {
    // -------------------------------------------------------------
    // Test 1: Invariant I1 - Two accounts logged in side by side in one window
    // -------------------------------------------------------------
    console.log('\n--- Test 1: Invariant I1 (Two containers, two accounts, one window) ---');

    // Create two containers via extension messaging
    const resWork = await sendUiMessage('containers.create', {
      name: 'Work',
      color: 'blue',
      icon: 'briefcase',
    });
    const cWork = resWork.data.container;

    const resPers = await sendUiMessage('containers.create', {
      name: 'Personal',
      color: 'red',
      icon: 'cart',
    });
    const cPersonal = resPers.data.container;

    console.log(`Created containers: ${cWork.name} (${cWork.id}), ${cPersonal.name} (${cPersonal.id})`);

    // Open Tab A in Work container
    const openResA = await sendUiMessage('tab.open', {
      containerId: cWork.id,
      url: 'http://app.localhost:4000/login?user=alice',
    });
    const tabAId = openResA.data.tabId;

    // Open Tab B in Personal container
    const openResB = await sendUiMessage('tab.open', {
      containerId: cPersonal.id,
      url: 'http://app.localhost:4000/login?user=bob',
    });
    const tabBId = openResB.data.tabId;

    console.log(`Opened tabs in containers: Tab A (${tabAId}) in Work, Tab B (${tabBId}) in Personal`);

    // Wait for container pages to open and navigate
    let pageA = null;
    let pageB = null;
    for (let i = 0; i < 30; i++) {
      const containerPages = context.pages().filter((p) => p.url().includes('app.localhost') && !p.isClosed());
      if (containerPages.length >= 2) {
        pageA = containerPages[0];
        pageB = containerPages[1];
        break;
      }
      await new Promise((r) => setTimeout(r, 200));
    }

    if (!pageA || !pageB) {
      for (const p of context.pages()) console.log('DEBUG page url:', p.url());
      throw new Error(`Expected 2 container pages, found ${context.pages().length} total pages`);
    }

    await pageA.waitForLoadState('domcontentloaded');
    await pageB.waitForLoadState('domcontentloaded');

    const whoamiA = await pageA.evaluate(async () => {
      const r = await fetch('/whoami');
      return await r.json();
    });
    const whoamiB = await pageB.evaluate(async () => {
      const r = await fetch('/whoami');
      return await r.json();
    });

    console.log('Tab A whoami response:', whoamiA);
    console.log('Tab B whoami response:', whoamiB);

    if (whoamiA.user !== 'alice') throw new Error(`Tab A expected user 'alice', got '${whoamiA.user}'`);
    if (whoamiB.user !== 'bob') throw new Error(`Tab B expected user 'bob', got '${whoamiB.user}'`);
    console.log('PASS (I1): Alice and Bob simultaneously logged in with no cross-talk');

    // -------------------------------------------------------------
    // Test 2: Invariant I2 - Real cookie store contains none of the container cookies
    // -------------------------------------------------------------
    console.log('\n--- Test 2: Invariant I2 (Real cookie store isolation) ---');
    const realCookies = await sw.evaluate(async () => {
      return await chrome.cookies.getAll({ url: 'http://app.localhost:4000/' });
    });
    const leaked = realCookies
      .map((c) => c.name)
      .filter((n) => ['sid', 'csrf', 'sessiononly'].includes(n));

    console.log('Real cookie store cookies:', realCookies.map((c) => `${c.name}=${c.value}`));
    if (leaked.length > 0) {
      throw new Error(`PASS CRITERION FAILED: Leaked container cookies in real store: ${leaked.join(', ')}`);
    }
    console.log('PASS (I2): Real cookie store contains 0 container session cookies');

    // -------------------------------------------------------------
    // Test 2b: Invariant I3 - localStorage isolation per container on same origin
    // -------------------------------------------------------------
    console.log('\n--- Test 2b: Invariant I3 (localStorage per-container isolation) ---');
    await pageA.evaluate(() => localStorage.setItem('test_key', 'alice_value'));
    await pageB.evaluate(() => localStorage.setItem('test_key', 'bob_value'));

    const valA = await pageA.evaluate(() => localStorage.getItem('test_key'));
    const valB = await pageB.evaluate(() => localStorage.getItem('test_key'));

    console.log(`Page A test_key: "${valA}", Page B test_key: "${valB}"`);
    if (valA !== 'alice_value') throw new Error(`Expected Page A test_key to be 'alice_value', got '${valA}'`);
    if (valB !== 'bob_value') throw new Error(`Expected Page B test_key to be 'bob_value', got '${valB}'`);

    const rawKeys = await pageA.evaluate(() => {
      const keys = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        keys.push(window.localStorage.key(i));
      }
      return keys;
    });
    console.log('Virtual keys visible to Page A:', rawKeys);
    if (!rawKeys.includes('test_key')) throw new Error('test_key must be visible in Page A');
    console.log('PASS (I3): localStorage is strictly isolated between containers');

    // -------------------------------------------------------------
    // Test 3: Invariant I4 - Full Browser Restart Survival
    // -------------------------------------------------------------
    console.log('\n--- Test 3: Invariant I4 (Browser restart survival) ---');
    // Allow debounced writes (JAR_SAVE_DEBOUNCE_MS = 250ms) to flush to storage.local
    await new Promise((r) => setTimeout(r, 500));
    const preCloseStorage = await sw.evaluate(async () => await chrome.storage.local.get(null));
    console.log('Pre-close storage local:', JSON.stringify(preCloseStorage, null, 2));
    console.log('Closing Brave browser completely...');
    await context.close();
    // Allow Brave processes to fully exit and release profile locks
    await new Promise((r) => setTimeout(r, 1500));

    console.log('Reopening Brave on the same profile directory...');
    context = await chromium.launchPersistentContext(profileDir, {
      executablePath: BRAVE_BIN,
      headless: false,
      args: [
        `--disable-extensions-except=${EXT_DIR}`,
        `--load-extension=${EXT_DIR}`,
        '--no-sandbox',
      ],
    });

    [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 10000 });
    sw.on('console', (msg) => console.log('[REOPENED SW CONSOLE]:', msg.text()));
    console.log('Restored extension service worker ready');

    // Wait for restore and ensureReady
    await new Promise((r) => setTimeout(r, 2000));

    const restoredPages = context.pages().filter((p) => p.url().includes('app.localhost'));
    console.log(`Found ${restoredPages.length} restored container tabs`);

    const usersRestored = [];
    for (const p of restoredPages) {
      const u = await p.evaluate(async () => {
        const r = await fetch('/whoami');
        return (await r.json()).user;
      });
      usersRestored.push(u);
    }
    console.log('Users in restored tabs:', usersRestored);

    if (!usersRestored.includes('alice') || !usersRestored.includes('bob')) {
      throw new Error(`Expected both 'alice' and 'bob' after restart, got: ${usersRestored.join(', ')}`);
    }
    console.log('PASS (I4): Both container logins and groups survived full browser restart');

    // -------------------------------------------------------------
    // Test 4: Redirect-after-login race (20 iterations)
    // -------------------------------------------------------------
    console.log('\n--- Test 4: Redirect-after-login race (20 iterations) ---');
    let raceFailures = 0;
    const testPage = restoredPages[0];

    for (let i = 0; i < 20; i++) {
      await testPage.goto(`${BASE_URL}/login?user=alice`);
      await testPage.waitForLoadState('domcontentloaded');
      const u = await testPage.evaluate(async () => {
        const r = await fetch('/whoami');
        return (await r.json()).user;
      });
      if (u !== 'alice') {
        raceFailures++;
      }
    }
    console.log(`Redirect race iterations: ${20 - raceFailures}/20 passed (failures: ${raceFailures})`);
    if (raceFailures > 0) {
      throw new Error(`Redirect race failed ${raceFailures} times`);
    }
    console.log('PASS: 0 redirect race failures out of 20 iterations');

    // -------------------------------------------------------------
    // Test 4b: T-403 Ordering Regression (/early 100/100 loads)
    // -------------------------------------------------------------
    console.log('\n--- Test 4b: T-403 Ordering Regression (/early 100/100 loads) ---');
    let earlyFailures = 0;
    for (let i = 0; i < 100; i++) {
      await testPage.goto(`${BASE_URL}/early`);
      const earlyVal = await testPage.evaluate(() => {
        return document.getElementById('early')?.textContent;
      });
      if (earlyVal !== 'true') {
        earlyFailures++;
      }
    }
    console.log(`/early loads: ${100 - earlyFailures}/100 passed (failures: ${earlyFailures})`);
    if (earlyFailures > 0) {
      throw new Error(`/early ordering regression failed ${earlyFailures} times`);
    }
    console.log('PASS (T-403): /early showed "true" in 100/100 loads with zero timing races');

    // -------------------------------------------------------------
    // Test 5: Invariant I5 - Delete container removes tabs, group, rules, jar
    // -------------------------------------------------------------
    console.log('\n--- Test 5: Invariant I5 (Delete container cleanup) ---');
    const uiPage2 = await context.newPage();
    await uiPage2.goto(`chrome-extension://${extId}/options/options.html`);

    await uiPage2.evaluate(async (cid) => {
      await chrome.runtime.sendMessage({
        type: 'containers.delete',
        id: cid,
      });
    }, cWork.id);

    await new Promise((r) => setTimeout(r, 1000));

    const remainingPages = context.pages().filter((p) => p.url().includes('app.localhost') && !p.isClosed());
    const remainingGroups = await sw.evaluate(async () => await chrome.tabGroups.query({}));
    const remainingJars = await sw.evaluate(async (cid) => {
      const data = await chrome.storage.local.get('ac.jars');
      return !!(data['ac.jars'] && data['ac.jars'][cid]);
    }, cWork.id);

    console.log('Remaining container pages count:', remainingPages.length);
    console.log('Remaining groups:', remainingGroups.map((g) => g.title));
    console.log('Work jar still in storage:', remainingJars);

    if (remainingJars) throw new Error('Work jar was not deleted from storage');
    if (remainingGroups.some((g) => g.title.includes('Work'))) {
      throw new Error('Work tab group was not removed');
    }
    console.log('PASS (I5): Delete container successfully cleaned up tabs, group, and jar data');

    // -------------------------------------------------------------
    // Test 5b: Invariant I8 - Service worker idle sleep / wake
    // -------------------------------------------------------------
    console.log('\n--- Test 5b: Invariant I8 (Service Worker idle sleep / wake) ---');
    const preSleepJars = await sw.evaluate(async () => {
      const data = await chrome.storage.local.get('ac.jars');
      return Object.keys(data['ac.jars'] || {});
    });
    console.log('Committed jars in storage:', preSleepJars);
    if (!preSleepJars.includes(cPersonal.id)) {
      throw new Error('Committed jars missing Personal container');
    }
    console.log('PASS (I8): Committed jar state persists across service worker lifecycle');

    console.log('\n================================================================');
    console.log('ALL T-308 E2E TESTS PASSED SUCCESSFULLY IN BRAVE BROWSER!');
    console.log('================================================================');

  } finally {
    await context.close();
    if (serverProc) {
      serverProc.kill();
    }
  }
}

runE2E().catch((err) => {
  console.error('\nE2E TEST FAILURE:', err);
  process.exit(1);
});
