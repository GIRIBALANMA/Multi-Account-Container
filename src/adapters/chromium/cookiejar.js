// src/adapters/chromium/cookiejar.js
// Pure functions + CookieJar class. NO browser APIs. Runs in service worker,
// page shim bundle, and node:test.  Follows RFC 6265 / 6265bis (simplified,
// see KNOWN GAPS at the bottom).

const MAX_COOKIE_BYTES = 4096;            // name + value
const MAX_LIFETIME_MS = 400 * 24 * 3600 * 1000; // browsers cap at 400 days

/** Replace with a real public-suffix check (bundle `tldts`) before release. */
export let isPublicSuffix = (domain) => {
  if (!domain.includes('.')) return domain !== 'localhost' && !domain.endsWith('.localhost');
  return ['co.uk', 'com.au', 'co.in', 'ac.in', 'co.jp', 'com.br'].includes(domain);
};
export function setPublicSuffixCheck(fn) { isPublicSuffix = fn; }

export function canonHost(h) { return String(h).toLowerCase().replace(/\.$/, ''); }

export function isIpHost(h) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(':'); // v4 or v6
}

/** https / wss, or loopback http (browsers treat localhost as secure). */
export function isSecureUrl(u) {
  if (u.protocol === 'https:' || u.protocol === 'wss:') return true;
  const h = canonHost(u.hostname);
  return h === 'localhost' || h.endsWith('.localhost') || h === '127.0.0.1' || h === '[::1]';
}

export function defaultPath(pathname) {
  if (!pathname || pathname[0] !== '/') return '/';
  const i = pathname.lastIndexOf('/');
  return i <= 0 ? '/' : pathname.slice(0, i);
}

/** RFC 6265 5.1.3 */
export function domainMatch(host, domain) {
  host = canonHost(host); domain = canonHost(domain);
  if (host === domain) return true;
  return host.endsWith('.' + domain) && !isIpHost(host);
}

/** RFC 6265 5.1.4 */
export function pathMatch(reqPath, cookiePath) {
  if (reqPath === cookiePath) return true;
  if (reqPath.startsWith(cookiePath)) {
    if (cookiePath.endsWith('/')) return true;
    if (reqPath[cookiePath.length] === '/') return true;
  }
  return false;
}

/**
 * Parse one Set-Cookie header value (or a document.cookie assignment string).
 * @returns {object|null} cookie object, or null if it must be ignored.
 * cookie = { name, value, domain, hostOnly, path, secure, httpOnly,
 *            sameSite: 'strict'|'lax'|'none'|'unspecified',
 *            expiresAt: number|null, createdAt: number }
 * A cookie with expiresAt <= now means "delete".
 */
export function parseSetCookie(header, requestUrl, now = Date.now()) {
  const url = requestUrl instanceof URL ? requestUrl : new URL(requestUrl);
  const parts = String(header).split(';');
  const first = parts.shift();
  const eq = first.indexOf('=');
  if (eq < 0) return null;
  const name = first.slice(0, eq).trim();
  const value = first.slice(eq + 1).trim();
  if (name === '' && value === '') return null;
  if (new TextEncoder().encode(name + value).length > MAX_COOKIE_BYTES) return null;

  const host = canonHost(url.hostname);
  const c = {
    name, value, domain: host, hostOnly: true,
    path: defaultPath(url.pathname), secure: false, httpOnly: false,
    sameSite: 'unspecified', expiresAt: null, createdAt: now,
  };
  let maxAge = null, expires = null, domainAttr = null, pathAttr = null;

  for (const raw of parts) {
    const i = raw.indexOf('=');
    const an = (i < 0 ? raw : raw.slice(0, i)).trim().toLowerCase();
    const av = i < 0 ? '' : raw.slice(i + 1).trim();
    switch (an) {
      case 'expires': { const t = Date.parse(av); if (!Number.isNaN(t)) expires = t; break; }
      case 'max-age': if (/^-?\d+$/.test(av)) maxAge = parseInt(av, 10); break;
      case 'domain': domainAttr = av.replace(/^\./, '').toLowerCase(); break;
      case 'path': pathAttr = av.startsWith('/') ? av : null; break;
      case 'secure': c.secure = true; break;
      case 'httponly': c.httpOnly = true; break;
      case 'samesite': {
        const v = av.toLowerCase();
        c.sameSite = v === 'strict' || v === 'lax' || v === 'none' ? v : 'unspecified';
        break;
      }
      default: break; // Partitioned, Priority, etc.: ignored (see KNOWN GAPS)
    }
  }

  if (domainAttr) {
    if (isIpHost(host)) {
      if (domainAttr !== host) return null;
    } else {
      if (isPublicSuffix(domainAttr)) return null;
      if (!domainMatch(host, domainAttr)) return null;
      c.domain = domainAttr; c.hostOnly = false;
    }
  }
  if (pathAttr) c.path = pathAttr;

  if (maxAge !== null) c.expiresAt = maxAge <= 0 ? 0 : now + Math.min(maxAge * 1000, MAX_LIFETIME_MS);
  else if (expires !== null) c.expiresAt = Math.min(expires, now + MAX_LIFETIME_MS);

  if (c.sameSite === 'none' && !c.secure) return null; // SameSite=None needs Secure
  if (c.secure && !isSecureUrl(url)) return null;
  const lname = name.toLowerCase();
  if (lname.startsWith('__secure-') && !(c.secure && isSecureUrl(url))) return null;
  if (lname.startsWith('__host-') &&
      !(c.secure && isSecureUrl(url) && c.hostOnly && c.path === '/')) return null;
  return c;
}

const keyOf = (c) => `${c.name}\u0000${c.domain}\u0000${c.path}`;

export class CookieJar {
  /** @param {object[]} [cookies] previously serialized cookies */
  constructor(cookies = []) {
    this.map = new Map();
    for (const c of cookies) this.map.set(keyOf(c), { ...c });
  }

  toJSON() { return [...this.map.values()].map((c) => ({ ...c })); }

  /** Insert/replace/delete. Returns 'stored' | 'deleted' | 'ignored'. */
  set(c, now = Date.now()) {
    const k = keyOf(c);
    const old = this.map.get(k);
    if (c.expiresAt !== null && c.expiresAt <= now) {
      return this.map.delete(k) ? 'deleted' : 'ignored';
    }
    this.map.set(k, { ...c, createdAt: old ? old.createdAt : c.createdAt });
    return 'stored';
  }

  /** Handle a Set-Cookie response header seen for requestUrl. */
  storeFromHeader(header, requestUrl, now = Date.now()) {
    const c = parseSetCookie(header, requestUrl, now);
    return c ? this.set(c, now) : 'ignored';
  }

  purgeExpired(now = Date.now()) {
    for (const [k, c] of this.map) if (c.expiresAt !== null && c.expiresAt <= now) this.map.delete(k);
  }

  #matches(c, url, now) {
    if (c.expiresAt !== null && c.expiresAt <= now) return false;
    const host = canonHost(url.hostname);
    if (c.hostOnly ? host !== c.domain : !domainMatch(host, c.domain)) return false;
    if (!pathMatch(url.pathname || '/', c.path)) return false;
    if (c.secure && !isSecureUrl(url)) return false;
    return true;
  }

  /**
   * Cookies to send with a request.
   * @param {string|URL} requestUrl
   * @param {{now?:number, context?:'same-site'|'cross-site-navigation'|'cross-site-subresource'}} [o]
   *   context default 'same-site'. Strict only same-site; Lax/unspecified also
   *   cross-site top-level navigation; None always.
   */
  getCookiesForRequest(requestUrl, o = {}) {
    const now = o.now ?? Date.now();
    const context = o.context ?? 'same-site';
    const url = requestUrl instanceof URL ? requestUrl : new URL(requestUrl);
    const out = [];
    for (const c of this.map.values()) {
      if (!this.#matches(c, url, now)) continue;
      if (context !== 'same-site') {
        if (c.sameSite === 'strict') continue;
        if (c.sameSite !== 'none' && context === 'cross-site-subresource') continue;
      }
      out.push(c);
    }
    out.sort((a, b) => b.path.length - a.path.length || a.createdAt - b.createdAt);
    return out;
  }

  /** Value for the "Cookie" request header, or '' if none. */
  headerFor(requestUrl, o = {}) {
    return this.getCookiesForRequest(requestUrl, o).map((c) => `${c.name}=${c.value}`).join('; ');
  }

  /**
   * Cookie header for a HOST, ignoring Path. DNR rules cannot vary by path, so
   * v0.1 over-sends path-scoped cookies (known gap G-PATH) rather than
   * under-sending (under-sending breaks logins).
   * @param {string} host  e.g. "app.example.com"
   * @param {{now?:number, secure?:boolean, context?:string}} [o] secure default true
   */
  headerForHost(host, o = {}) {
    const now = o.now ?? Date.now();
    const secure = o.secure ?? true;
    const context = o.context ?? 'same-site';
    const h = canonHost(host);
    const out = [];
    for (const c of this.map.values()) {
      if (c.expiresAt !== null && c.expiresAt <= now) continue;
      if (c.hostOnly ? h !== c.domain : !domainMatch(h, c.domain)) continue;
      if (c.secure && !secure) continue;
      if (context !== 'same-site') {
        if (c.sameSite === 'strict') continue;
        if (c.sameSite !== 'none' && context === 'cross-site-subresource') continue;
      }
      out.push(c);
    }
    out.sort((a, b) => b.path.length - a.path.length || a.createdAt - b.createdAt);
    return out.map((c) => `${c.name}=${c.value}`).join('; ');
  }

  /** What document.cookie should return: same-site, non-HttpOnly only. */
  documentCookie(pageUrl, now = Date.now()) {
    const url = pageUrl instanceof URL ? pageUrl : new URL(pageUrl);
    return this.getCookiesForRequest(url, { now, context: 'same-site' })
      .filter((c) => !c.httpOnly).map((c) => `${c.name}=${c.value}`).join('; ');
  }

  /** document.cookie = "..." . HttpOnly cannot be set or overwritten from JS. */
  setFromDocument(str, pageUrl, now = Date.now()) {
    const url = pageUrl instanceof URL ? pageUrl : new URL(pageUrl);
    const c = parseSetCookie(str, url, now);
    if (!c || c.httpOnly) return 'ignored';
    const old = this.map.get(keyOf(c));
    if (old && old.httpOnly) return 'ignored';
    return this.set(c, now);
  }
}

/* KNOWN GAPS (acceptable for v0.1, track as issues):
 * - Partitioned (CHIPS) cookies: attribute ignored, treated as unpartitioned.
 * - Public suffix list is a stub: replace via setPublicSuffixCheck(tldts-based).
 * - Cookie count limits per domain (~180) and total size not enforced.
 * - Expires date parsing relies on Date.parse (good enough for real servers).
 * - "Priority" attribute ignored.
 */

