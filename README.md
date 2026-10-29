# Account Containers (Brave / Chromium)

Stay logged into several accounts of the same website simultaneously in the same window, each in an isolated, persistent container.

Targeted and verified on **Brave Browser (Chromium-based)**.

---

## Key Features

- **Side-by-Side Multi-Account Logins**: Run Alice and Bob accounts of the same web application simultaneously in one window with zero cross-talk.
- **Strict Real Cookie Store Isolation**: Real browser cookie store (`brave://settings/content/all`) contains zero container credentials (`sid`, `csrf`, `sessiononly` are completely stripped from browser storage).
- **Restart Survival**: Containers, custom tab groups, cookie jars, and active sessions persist across full browser restarts when session restore ("Continue where you left off") is enabled.
- **Client-Side Storage Isolation**: `localStorage`, `sessionStorage`, and non-HttpOnly `document.cookie` are isolated per container via MAIN-world isolation shims.
- **Native Visual Grouping**: Tabs in each container automatically organize into color-coded tab groups formatted as `${emoji} ${name}`.

---

## Architecture (Strategy B - Per-Tab DNR)

```
[ Web Request ]
      │
      ▼
[ DeclarativeNetRequest Session Rules ]
  ├─ Priority 1 (Base): Strip real-store Cookie request header & Set-Cookie response header
  └─ Priority 10+ (Host): Inject container-specific Cookie request header from cookie jar
      │
      ▼
[ WebRequest onHeadersReceived (extraHeaders) ]
  └─ Captures incoming Set-Cookie headers -> updates per-container cookie jar in storage.local
      │
      ▼
[ Page Storage Isolation (MAIN world) ]
  ├─ Proxy traps for localStorage & sessionStorage with container namespacing (__ac_<cid>__)
  ├─ document.cookie getter/setter virtualization
  └─ Blocks Service Workers to prevent background cache leakage across containers
```

---

## Automated Verification & Invariants

All core isolation invariants (I1–I8) are verified via automated unit and end-to-end tests:

- **Invariant I1**: Tab in container A never carries cookies belonging to container B or real store.
- **Invariant I2**: Browser's real cookie store never contains container cookies.
- **Invariant I3**: `localStorage` and `sessionStorage` written in container A cannot be read from container B on the same origin.
- **Invariant I4**: After a full browser restart, every container, its cookie jar, and tab bindings are restored with valid logins.
- **Invariant I5**: Deleting a container removes its jar, tab group, tab bindings, and DNR rules.
- **Invariant I6**: Cookie values never appear in logs, error objects, or message payloads sent to UI.
- **Invariant I7**: Container ID is derived strictly from `sender.tab` in the background (never trusted from page payloads).
- **Invariant I8**: Service worker idle sleep and wake preserves committed state without data loss.

### Running Tests

```bash
# Install dependencies
npm install

# Build extension bundles for Chromium and Firefox
npm run build

# Run all 73 unit tests
npm test

# Run full end-to-end acceptance tests in Brave Browser
# (Tests I1, I2, I3, I4, I5, I8, 20 redirect iterations, and 100/100 early load tests)
npm run test:e2e
```

---

## Installation in Brave Browser

1. Build the extension:
   ```bash
   npm run build
   ```
2. Open Brave and navigate to `brave://extensions`.
3. Toggle on **Developer mode** in the top-right corner.
4. Click **Load unpacked**.
5. Select the `dist/chromium` folder from this repository.

---

## Manual Acceptance Checklist

To manually verify the extension in Brave:

1. **Create Containers**:
   - Click the Account Containers icon in the toolbar.
   - Click **+ New Container**, enter "Work" (Blue, Briefcase).
   - Create another container named "Personal" (Red, Shopping Cart).
2. **Open Tabs Side-by-Side**:
   - In the popup, click the "+" next to "Work" to open a Work tab.
   - Click the "+" next to "Personal" to open a Personal tab.
   - Both tabs appear in distinct tab groups: `💼 Work` (blue) and `🛒 Personal` (red).
3. **Login to Two Different Accounts**:
   - In Work tab: log into Account A (e.g., `http://app.localhost:4000/login?user=alice`).
   - In Personal tab: log into Account B (e.g., `http://app.localhost:4000/login?user=bob`).
   - Verify both tabs display their respective usernames with no cross-talk.
4. **Audit Real Cookie Store**:
   - Open `brave://settings/content/all` (or run `chrome.cookies.getAll({})`).
   - Confirm neither Alice's nor Bob's session cookies appear in the real browser cookie store.
5. **Browser Restart Test**:
   - Ensure Brave is configured to "Continue where you left off" (`brave://settings/getStarted`).
   - Completely quit Brave (`Ctrl+Q`).
   - Reopen Brave.
   - Verify both tab groups `💼 Work` and `🛒 Personal` are restored, and both accounts remain logged in.
6. **Container Deletion**:
   - Open extension Options page (`chrome-extension://<id>/options/options.html`).
   - Delete "Work" container.
   - Confirm Work tabs are closed, the tab group is removed, and all associated session rules and jar data are deleted.

---

## Known Limitations & Edge Cases

- **G-PATH**: DNR rules operate at host granularity. Path-scoped cookies are over-sent rather than under-sent to prevent broken authentication flows.
- **Service Workers**: Blocked inside containers (`blockServiceWorkers: true`) because Service Worker caches are origin-wide and bypass per-tab network rules.
- **Browser Session Restore**: Tab group title restoration on restart requires Brave's "Continue where you left off" setting to be enabled.

---

## Privacy Policy

**Account Containers stores all data locally on your device.**
- No cookies, credentials, browsing activity, or container identifiers are ever transmitted to external servers, cloud storage, or third-party analytics.
- Per-container cookie jars are stored strictly in `chrome.storage.local` on your local filesystem.
- The real browser cookie store never receives container session cookies.

---

## Store Listing Description & Permissions Justification

**Single-Purpose Description:**
Enables users to manage multiple concurrent logins on the same website within isolated per-tab containers in Brave and Chromium browsers.

**Permission Justifications:**
- `declarativeNetRequest`: Required to modify HTTP request/response headers per-tab in real time to isolate container cookies without using the real cookie store.
- `webRequest`: Required to capture `Set-Cookie` response headers in `onHeadersReceived` to populate isolated per-container cookie jars.
- `cookies`: Required to verify and strip container cookies from the real browser cookie store.
- `storage` & `unlimitedStorage`: Required to persist container definitions, settings, and isolated cookie jars locally across browser sessions.
- `tabs` & `tabGroups`: Required to associate tabs with containers and organize them visually into labeled tab groups that survive browser restarts.
- `webNavigation`: Required to detect frame navigation commitments and inject page storage isolation shims before page scripts execute.
- `scripting`: Required to register MAIN-world content scripts at `document_start` to isolate `localStorage` and `sessionStorage`.
- `contextMenus`: Required to provide "Open link in container..." right-click context menu options.
- `<all_urls>`: Required because containers must function across arbitrary user-specified websites.

# Multi-Account-Container
