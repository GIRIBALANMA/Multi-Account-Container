# Graph Report - .  (2026-10-29)

## Corpus Check
- 56 files · ~116,720 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 298 nodes · 405 edges · 24 communities (18 shown, 6 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 5 edges (avg confidence: 0.5)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Cookie Jars & Background Service
- Tab Groups & Window Mapping
- Popup UI & Container Actions
- RFC 6265 Cookie Parser & Jar
- Chromium Isolation Adapter
- Manifest Permissions & APIs
- Options Page UI & Settings
- Package Configuration & Build Tools
- Spike Verification Background Harness
- DeclarativeNetRequest Rule Engine
- WebRequest Observer & Cookie Capture
- Core Invariants & Design Decisions
- Multi-Account Test Server
- ESBuild & Artifact Bundler
- Spike Test Runner
- MAIN World Page Shim
- Playwright E2E Test Suite
- Documentation & User Guides
- Storage Virtualization & Injection
- Project Memory & Architecture State
- Gate HTML Template

## God Nodes (most connected - your core abstractions)
1. `CookieJar` - 17 edges
2. `permissions` - 10 edges
3. `parseSetCookie()` - 10 edges
4. `titleFor()` - 8 edges
5. `AcError` - 8 edges
6. `domainMatch()` - 7 edges
7. `canonHost()` - 6 edges
8. `scripts` - 5 edges
9. `ICON_EMOJI` - 5 edges
10. `makeRouter()` - 5 edges

## Surprising Connections (you probably didn't know these)
- `Options Page UI` --references--> `Account Containers Architecture`  [EXTRACTED]
  src/options/options.html → README.md
- `Popup Page UI` --references--> `Account Containers Architecture`  [EXTRACTED]
  src/popup/popup.html → README.md
- `Multi-Account Restart & Session Restore Fix` --implements--> `Invariant I4 (Full Browser Restart Survival)`  [EXTRACTED]
  memory.md → build.txt
- `Multi-Account Restart & Session Restore Fix` --implements--> `Section 21.6 (Browser Restart Recovery)`  [EXTRACTED]
  memory.md → build.txt
- `syncUngroupTabs()` --calls--> `titleFor()`  [EXTRACTED]
  src/background.js → src/adapters/chromium/groups.js

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Core Isolation Invariants** — build_invariant_i1_login_coexistence, build_invariant_i2_real_store_isolation, build_invariant_i3_localstorage_namespacing, build_invariant_i4_restart_survival [EXTRACTED 1.00]

## Communities (24 total, 6 thin omitted)

### Community 0 - "Cookie Jars & Background Service"
Cohesion: 0.06
Nodes (28): makeJars(), adapter, DEFAULT_SETTINGS, ensureReady, groups, handlers, jars, observer (+20 more)

### Community 1 - "Tab Groups & Window Mapping"
Cohesion: 0.08
Nodes (7): makeGroups(), titleFor(), makeEnsureReady(), setupBindingListeners(), makeTabmap(), syncUngroupTabs(), ICON_EMOJI

### Community 2 - "Popup UI & Container Actions"
Cohesion: 0.07
Nodes (29): actionModal, activeTabStatusEl, btnCancelCreate, btnMoveTab, btnOptions, btnReopenSite, btnShowCreate, COLOR_MAP (+21 more)

### Community 3 - "RFC 6265 Cookie Parser & Jar"
Cohesion: 0.16
Nodes (12): RFC-6265, canonHost(), CookieJar, defaultPath(), domainMatch(), isIpHost(), isPublicSuffix(), isSecureUrl() (+4 more)

### Community 5 - "Manifest Permissions & APIs"
Cohesion: 0.11
Nodes (17): <all_urls>, cookies, declarativeNetRequest, declarativeNetRequestFeedback, scripting, storage, tabGroups, tabs (+9 more)

### Community 6 - "Options Page UI & Settings"
Cohesion: 0.14
Nodes (17): checkBlockSw, checkInpageIndicator, checkPersistSession, checkStrictCache, checkUseTabGroups, createStatus, formCreate, inputNewName (+9 more)

### Community 7 - "Package Configuration & Build Tools"
Cohesion: 0.12
Nodes (16): esbuild, description, devDependencies, esbuild, playwright, web-ext, name, scripts (+8 more)

### Community 8 - "Spike Verification Background Harness"
Cohesion: 0.13
Nodes (3): boundTabs, log, s06Latencies

### Community 9 - "DeclarativeNetRequest Rule Engine"
Cohesion: 0.20
Nodes (8): buildTabRules(), labels(), PRIORITY_BASE, PRIORITY_HOST, replaceTabRulesPayload(), RESOURCE_TYPES, makeRules(), MAX_HOSTS_PER_TAB

### Community 11 - "Core Invariants & Design Decisions"
Cohesion: 0.25
Nodes (8): Decision D13 (Strategy B Per-Tab DNR Rules), Decision D9 (Chromium Tab Groups Binding), Invariant I1 (Simultaneous Multi-Logins), Invariant I2 (Real Cookie Store Isolation), Invariant I4 (Full Browser Restart Survival), Section 21.6 (Browser Restart Recovery), Account Containers Spec (v2), Multi-Account Restart & Session Restore Fix

### Community 13 - "ESBuild & Artifact Bundler"
Cohesion: 0.50
Nodes (4): buildTarget(), copyDirSync(), entries, targets

### Community 14 - "Spike Test Runner"
Cohesion: 0.60
Nodes (4): EXT_DIR, run(), setShieldsDown(), setupProfile()

### Community 15 - "MAIN World Page Shim"
Cohesion: 0.60
Nodes (3): installShim(), createFakeWindow(), runInFakeContext()

### Community 16 - "Playwright E2E Test Suite"
Cohesion: 0.60
Nodes (4): EXT_DIR, isServerRunning(), runE2E(), setupProfile()

### Community 17 - "Documentation & User Guides"
Cohesion: 0.50
Nodes (4): Account Containers Architecture, Multi-Account Container Isolation, Options Page UI, Popup Page UI

## Knowledge Gaps
- **99 isolated node(s):** `targets`, `entries`, `name`, `version`, `description` (+94 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **6 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `ICON_EMOJI` connect `Tab Groups & Window Mapping` to `Cookie Jars & Background Service`, `Popup UI & Container Actions`, `Options Page UI & Settings`?**
  _High betweenness centrality (0.060) - this node is a cross-community bridge._
- **Why does `CookieJar` connect `RFC 6265 Cookie Parser & Jar` to `Cookie Jars & Background Service`, `DeclarativeNetRequest Rule Engine`, `WebRequest Observer & Cookie Capture`?**
  _High betweenness centrality (0.055) - this node is a cross-community bridge._
- **What connects `targets`, `entries`, `name` to the rest of the system?**
  _99 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Cookie Jars & Background Service` be split into smaller, more focused modules?**
  _Cohesion score 0.06196078431372549 - nodes in this community are weakly interconnected._
- **Should `Tab Groups & Window Mapping` be split into smaller, more focused modules?**
  _Cohesion score 0.07954545454545454 - nodes in this community are weakly interconnected._
- **Should `Popup UI & Container Actions` be split into smaller, more focused modules?**
  _Cohesion score 0.07311827956989247 - nodes in this community are weakly interconnected._
- **Should `Chromium Isolation Adapter` be split into smaller, more focused modules?**
  _Cohesion score 0.12280701754385964 - nodes in this community are weakly interconnected._