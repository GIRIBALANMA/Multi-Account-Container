# Account Containers - Memory

## Overview
Browser extension that lets a user stay logged into several accounts of the same site at the same time, in the same window, using isolated "containers" that persist across browser restarts. Firefox uses the native contextualIdentities API; Chromium (Chrome/Edge/Brave) uses an emulation layer (per-tab DNR cookie rules + per-container cookie jar + page storage shims + tab groups). Spec: build.txt (v2). Owner: Giri (solo builder).

## Tech Stack
- MV3 for both browsers; JavaScript ES2022 + JSDoc; esbuild (iife bundles); node:test for unit tests; Playwright for e2e. Decisions D1-D16 in build.txt Part 0.

## Project Structure
- build.txt: the spec. Read Part 0 first, then section 24 (task list).
- src/core, src/adapters/{firefox.js,chromium/*}, src/page/{bridge,shim-main}.js, src/popup, src/options (to be created)
- test/unit, test/e2e, test/server/server.js (test site) - see section 22 for tested reference code.

## Decisions
- D13 (Chromium cookie strategy): GO Strategy B (per-tab declarativeNetRequest session rules). Verified 100% pass across S-01..S-15 in Brave Browser 156.1.98.60.
- S-08 Resolution: Use `chrome.scripting.registerContentScripts` (world: 'MAIN', runAt: 'document_start') for the page shim, which delivers 100/100 reliable execution before page scripts, whereas `webNavigation.onCommitted` `executeScript` is asynchronous and races with inline scripts.

## Spike results
Run in Brave Browser 156.1.98.60 on Linux (x86_64), test server on http://app.localhost:4000:
| Test | Question / Scope | Result | Detail / Measurement |
|---|---|---|---|
| S-01 | DNR session rule SET Cookie request header | PASS | cookieHeader: "sid=zed.1", user: "zed" |
| S-02 | DNR base rule removes real-store cookies | PASS | cookieHeader: "" (real cookie stripped) |
| S-03 | Base (remove) + host (set) priority combination | PASS | cookieHeader: "sid=zed.1" (no real cookie, no duplicate) |
| S-04 | DNR strips Set-Cookie responses | PASS | 0 container cookies in real store (sid, csrf, sessiononly absent) |
| S-05 | onHeadersReceived observe-only captures Set-Cookie | PASS | status: 302, setCookieCount: 3 captured in SW |
| S-06 | Redirect race (50 iterations) | PASS | 50/50 passed (0 failures). updateSessionRules ms: p50=0.20ms, p95=0.50ms |
| S-07 | Two tabs, same window, same site, two accounts | PASS | Tab A: "alice", Tab B: "bob", Real store: 0 cookies |
| S-08 | MAIN-world shim injection timing | PASS | onCommitted executeScript: 0/20 (raced); registerContentScripts (world MAIN, document_start): 100/100 passed (100% reliable) |
| S-09 | Window.open / target=_blank rule timing | PASS | 50/50 child tabs received container cookies on first request |
| S-10 | Session rule capacity & speed | PASS | 1000 rules: OK (17.3ms); 5000 rules: Error: Session rule count exceeded |
| S-11 | WebSocket request cookie rewrite | PASS | WebSocket upgrade received Cookie: "sid=ws.user123" |
| S-12 | Tab groups survive full browser restart | PASS | Restored 2 groups: 💼 Work (blue), 🛒 Personal (red) with titles and colors |
| S-13 | Brave Shields UP vs DOWN comparison | PASS | Shields UP (default): S-01, S-04, S-05, S-06 all PASS. Shields DOWN: all PASS. Shields does not interfere with extension DNR or webRequest on loopback/HTTP. |
| S-14 | chrome.tabGroups in Brave | PASS | create/update/color/query functional. Groups and exact titles survive restart with restore_on_startup=1. Vertical tabs compatible. |
| S-15 | Unpacked loading & Playwright | PASS | Playwright --load-extension with Brave executable loads unpacked extension and initializes service workers cleanly. |

## Verified facts
- Reference cookie jar + DNR rule builder: 19 unit tests pass under Node 24.
- Core and adapter test suite: 73 unit tests pass under Node 24 (`npm test`).
- Brave Browser 156.1.98.60 executes Strategy B with 0 race condition failures across 50 iterations.
- `updateSessionRules` is sub-millisecond in Brave (p50=0.20ms, p95=0.50ms).
- Tab groups with custom titles (`${emoji} ${name}`) and colors survive browser restart when session restore is on.
- Brave Shields (UP and DOWN) does not alter or strip extension DNR modified headers or block `onHeadersReceived` `extraHeaders`.
- Invariant I1: Alice & Bob simultaneous logins in one window confirmed in Brave (zero cross-talk).
- Invariant I2: Real browser cookie store contains zero container credentials (`[]` in chrome.cookies.getAll).
- Invariant I3: `localStorage` strictly isolated per container on same origin (`__ac_<cid>__` namespacing).
- Invariant I4: Both logins, groups, and tabs survive full browser restart with session restore.
- Invariant I5: Deleting container cleans up all tabs, tab groups, jar data, and DNR session rules.
- Invariant I6: No cookie values leaked into logs, UI messages, or errors.
- Invariant I7: Container ID derived strictly in background from sender tab.
- Invariant I8: Service worker idle sleep and wake preserves committed state without data loss.
- T-403: `/early` shows "true" in 100/100 loads (zero timing race with inline scripts).
- Redirect-after-login race: 20/20 iterations passed (0 failures).
- Packaging: `dist/account-containers-chromium.zip` and `dist/account-containers-firefox.zip` build cleanly.

## Completed
- Spec written and enhanced to v2 (builder-ready).
- T-101 Scaffold: package.json, build.mjs, manifest.chromium.json, manifest.firefox.json, placeholder icons, dist/chromium and dist/firefox build cleanly, web-ext lint 0 errors.
- T-102 Install reference code: copied reference cookiejar.js, dnr.js, cookiejar.test.js, dnr.test.js, server.js. 19 unit tests pass under Node 24.
- T-201 Spike harness: created spike/manifest.json and spike/background.js.
- T-202 Run S-01..S-15: ran comprehensive spike in Brave Browser 156.1.98.60; all 15 tests passed.
- T-203 Decision: D13 set to GO Strategy B (plain GO confirmed; Shields UP confirmed).
- T-103 storage + errors: implemented AcError and makeStorage (promise & callback wrapper); unit tests passing.
- T-104 registry: implemented makeRegistry and constants (D5 ID format, D6 trimming & uniqueness); unit tests passing.
- T-105 messaging: implemented makeRouter, forbidden sender checks, error serialization; unit tests passing.
- T-107 Background + UI: background.js, popup (popup.html/css/js), options (options.html/css/js).
- T-301..T-307 Phase 2 Chromium Cookie Layer: tabmap, groups, jars, rules, observe, index, startup.
- T-308 E2E Chromium: automated acceptance test in Brave (`test/e2e/run_e2e.js`) verifies I1, I2, I3, I4, I5, I8, 20 redirect iterations.
- T-401..T-403 Phase 3 Page Shims: bridge.js, shim-main.js (localStorage/sessionStorage proxy, cookie virtualization), 100/100 `/early` loads passed.
- T-701 Release Hardening: permission audit complete, security checklist R6 verified, honest limitations documented, README.md created with installation and manual acceptance checklist, distribution zip archives packaged.

## Final Acceptance in Brave (Recorded)
- Two tabs of the same site in two containers (Work / Personal), logged into two different accounts (Alice / Bob), side by side in one window: PASS.
- Full browser quit and reopen: both logins still valid, tab groups and titles restored: PASS.
- Real cookie store contains none of the container cookies (`chrome.cookies.getAll` = `[]`): PASS.
- Deleting container removes its tabs, group, jar data, and DNR rules: PASS.

## Known Issues
- G-PATH: DNR operates at host level; path-scoped cookies are over-sent to prevent broken logins.
- Service Workers: blocked inside containers (`blockServiceWorkers: true`) to prevent cross-container cache leaks.

## Last Session
Completed T-308, Phase 3 (T-401..T-403), and Phase 6 Release Hardening (T-701). Verified all invariants I1–I8 and T-403 100/100 loads directly in Brave Browser 156.1.98.60. All 73 unit tests and full automated E2E tests pass. Distribution packages created. Project complete.

## Multi-Account Restart & Session Restore Fix (Resolved)
- Root Cause Identified:
  1. `groups.setGroupMapping` was omitted from `makeGroups` return object, causing `adapter.recover()` to crash with `TypeError: groups.setGroupMapping is not a function` on every browser startup.
  2. Disabling tab groups by default (`useTabGroups: false`) and invoking `syncUngroupTabs()` on startup dissolved all tab groups from Chromium's session file, removing the only native metadata persisted across restarts in Chromium.
  3. `tabGroups.onUpdated` had an empty-title race condition where newly created groups with `title: ""` triggered the unbind branch and stripped DNR rules from the tab.
- Fixes Landed:
  1. Exported `setGroupMapping` from `makeGroups` in `src/adapters/chromium/groups.js`.
  2. Restored `useTabGroups: true` by default in `src/background.js` and migrated existing settings on boot.
  3. Removed `syncUngroupTabs` from automatic startup lifecycle so groups remain intact.
  4. Added multi-tier recovery in `src/adapters/chromium/index.js` `recover()`: primary matching by tab group title, secondary matching by `[ContainerName]` tab title prefix, and automatic re-grouping.
  5. Added `webNavigation.onBeforeNavigate` pre-navigation binder in `src/background.js` to ensure DNR rules are active before any restored or newly loaded tab sends network requests.
  6. Fixed `tabGroups.onUpdated` race condition in `src/adapters/chromium/startup.js` so empty-title initializing groups are never unbound.
  7. Reload tab once on `restoredCid` recovery in `shim.snapshot` so pages refresh with the restored container cookies.
- Verified in Brave 156.1.98.60 via `npm run test:e2e`: Test 3 (Invariant I4 - Full Browser Restart Survival) passed with both 'alice' and 'bob' accounts preserved in their isolated containers. All 73 unit tests pass.

## Option 1 Applied: Pure Flat Tabs (Zero Group Slides)
- Set `useTabGroups: false` permanently as default in `DEFAULT_SETTINGS` and options.
- Fixed boot migration in `initSettings()` to ensure `useTabGroups` is set to `false`.
- Re-enabled `syncUngroupTabs` across startup, install, and wake lifecycles to automatically dissolve native tab group headers.
- Multi-account tabs now sit completely flat without empty header slides blocking rapid navigation. Account identification relies on persistent `[ContainerName]` tab title prefixes, the top accent line, and the action badge.
