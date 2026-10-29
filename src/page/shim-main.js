// src/page/shim-main.js
// MAIN world isolation shim.
// Must be ONE self-contained function with NO outer imports or references (Section 21.8).

export function installShim(cfg) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  var state = window.__acShimState;
  if (!state) {
    state = {
      ns: (cfg && cfg.ns) || 'default',
      prefix: '__ac_' + ((cfg && cfg.ns) || 'default') + '__',
      configured: !!(cfg && cfg.ns && cfg.ns !== 'pending'),
      blockServiceWorkers: !!(cfg && cfg.blockServiceWorkers),
      bridgeKey: (cfg && cfg.bridgeKey) || '',
      cookieStore: new Map(),
      initialized: false,
    };
    window.__acShimState = state;
    window.__acShim = {
      version: 1,
      get ns() { return state.ns; },
      set ns(v) { state.ns = v; state.prefix = '__ac_' + v + '__'; },
      get configured() { return state.configured; },
    };
  } else if (cfg && cfg.ns) {
    state.ns = cfg.ns;
    state.prefix = '__ac_' + cfg.ns + '__';
    state.configured = true;
    if (cfg.blockServiceWorkers !== undefined) {
      state.blockServiceWorkers = !!cfg.blockServiceWorkers;
    }
    if (cfg.bridgeKey) {
      state.bridgeKey = cfg.bridgeKey;
    }
  }

  if (cfg && typeof cfg.cookie === 'string' && cfg.cookie.trim()) {
    var pairs = cfg.cookie.split(';');
    for (var i = 0; i < pairs.length; i++) {
      var p = pairs[i].trim();
      var eq = p.indexOf('=');
      if (eq > 0) {
        state.cookieStore.set(p.slice(0, eq).trim(), p.slice(eq + 1).trim());
      }
    }
  }

  if (state.initialized) {
    return;
  }
  state.initialized = true;

  // -------------------------------------------------------------
  // 1. document.cookie Shim
  // -------------------------------------------------------------
  function getCookieString() {
    const list = [];
    state.cookieStore.forEach(function (v, k) {
      list.push(k + '=' + v);
    });
    return list.join('; ');
  }

  function setCookieString(val) {
    const str = String(val || '').trim();
    if (!str) return;
    const parts = str.split(';');
    const first = parts[0].trim();
    const eq = first.indexOf('=');
    if (eq <= 0) return;
    const name = first.slice(0, eq).trim();
    const value = first.slice(eq + 1).trim();

    // Check if Max-Age <= 0 or expires in past
    let isDelete = false;
    for (let i = 1; i < parts.length; i++) {
      const attr = parts[i].trim().toLowerCase();
      if (attr === 'httponly') return; // Cannot set HttpOnly from JS
      if (attr.startsWith('max-age=0') || attr.startsWith('max-age=-')) {
        isDelete = true;
      }
    }

    if (isDelete) {
      state.cookieStore.delete(name);
    } else {
      state.cookieStore.set(name, value);
    }

    // Post to bridge
    try {
      window.postMessage(
        { __ac: true, type: 'cookieSet', value: str, key: state.bridgeKey },
        '*'
      );
    } catch (e) {}
  }

  const docProto = Document.prototype || Object.getPrototypeOf(document);
  const origCookieDesc = Object.getOwnPropertyDescriptor(docProto, 'cookie') ||
    Object.getOwnPropertyDescriptor(document, 'cookie');

  try {
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      enumerable: true,
      get: function () {
        return getCookieString();
      },
      set: function (val) {
        setCookieString(val);
      },
    });
  } catch (e) {
    // If defineProperty on document instance fails, try on Document.prototype
    if (docProto && docProto !== document) {
      try {
        Object.defineProperty(docProto, 'cookie', {
          configurable: true,
          enumerable: true,
          get: function () {
            return getCookieString();
          },
          set: function (val) {
            setCookieString(val);
          },
        });
      } catch (e2) {}
    }
  }

  // -------------------------------------------------------------
  // 2. Storage (localStorage & sessionStorage) Proxies
  // -------------------------------------------------------------
  function wrapStorage(realStorage) {
    if (!realStorage) return realStorage;

    function getOwnKeys() {
      const keys = [];
      for (let i = 0; i < realStorage.length; i++) {
        const k = realStorage.key(i);
        if (k && k.startsWith(state.prefix)) {
          keys.push(k.slice(state.prefix.length));
        }
      }
      return keys;
    }

    const handler = {
      get(target, prop, receiver) {
        if (prop === 'getItem') {
          return function (key) {
            return realStorage.getItem(state.prefix + String(key));
          };
        }
        if (prop === 'setItem') {
          return function (key, value) {
            return realStorage.setItem(state.prefix + String(key), String(value));
          };
        }
        if (prop === 'removeItem') {
          return function (key) {
            return realStorage.removeItem(state.prefix + String(key));
          };
        }
        if (prop === 'clear') {
          return function () {
            const keys = getOwnKeys();
            for (let i = 0; i < keys.length; i++) {
              realStorage.removeItem(state.prefix + keys[i]);
            }
          };
        }
        if (prop === 'key') {
          return function (index) {
            const keys = getOwnKeys();
            return keys[index] !== undefined ? keys[index] : null;
          };
        }
        if (prop === 'length') {
          return getOwnKeys().length;
        }

        // Named property access
        if (typeof prop === 'string') {
          if (prop in target && typeof target[prop] === 'function') {
            return target[prop].bind(target);
          }
          const val = realStorage.getItem(state.prefix + prop);
          return val !== null ? val : undefined;
        }
        return Reflect.get(target, prop, receiver);
      },

      set(target, prop, value) {
        if (typeof prop === 'string') {
          realStorage.setItem(state.prefix + prop, String(value));
          return true;
        }
        return false;
      },

      deleteProperty(target, prop) {
        if (typeof prop === 'string') {
          realStorage.removeItem(state.prefix + prop);
          return true;
        }
        return false;
      },

      has(target, prop) {
        if (typeof prop === 'string') {
          if (prop in target) return true;
          return realStorage.getItem(state.prefix + prop) !== null;
        }
        return false;
      },

      ownKeys() {
        return getOwnKeys();
      },

      getOwnPropertyDescriptor(target, prop) {
        if (typeof prop === 'string') {
          const val = realStorage.getItem(state.prefix + prop);
          if (val !== null) {
            return {
              value: val,
              writable: true,
              enumerable: true,
              configurable: true,
            };
          }
        }
        return undefined;
      },
    };

    return new Proxy(realStorage, handler);
  }

  try {
    const wrappedLocal = wrapStorage(window.localStorage);
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      enumerable: true,
      get: function () {
        return wrappedLocal;
      },
    });
  } catch (e) {}

  try {
    const wrappedSession = wrapStorage(window.sessionStorage);
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      enumerable: true,
      get: function () {
        return wrappedSession;
      },
    });
  } catch (e) {}

  // -------------------------------------------------------------
  // 3. Storage Event Filter
  // -------------------------------------------------------------
  const origAddEventListener = window.addEventListener;
  window.addEventListener = function (type, listener, options) {
    if (type === 'storage' && typeof listener === 'function') {
      const wrappedListener = function (e) {
        if (e && e.key) {
          if (!e.key.startsWith(state.prefix)) return; // Drop events for other containers
          // Virtualize key
          const virtEvent = new StorageEvent('storage', {
            key: e.key.slice(state.prefix.length),
            oldValue: e.oldValue,
            newValue: e.newValue,
            url: e.url,
            storageArea: e.storageArea === window.sessionStorage ? window.sessionStorage : window.localStorage,
          });
          listener.call(this, virtEvent);
        } else {
          listener.call(this, e);
        }
      };
      return origAddEventListener.call(window, type, wrappedListener, options);
    }
    return origAddEventListener.call(window, type, listener, options);
  };

  // -------------------------------------------------------------
  // 4. Service Worker Blocking (7.5)
  // -------------------------------------------------------------
  if (state.blockServiceWorkers && navigator && navigator.serviceWorker) {
    navigator.serviceWorker.register = function () {
      return Promise.reject(new Error('Service workers are blocked inside Account Containers'));
    };
    if (typeof navigator.serviceWorker.getRegistrations === 'function') {
      navigator.serviceWorker.getRegistrations().then(function (regs) {
        for (let i = 0; i < regs.length; i++) {
          regs[i].unregister();
        }
      }).catch(function () {});
    }
  }
}

// Auto-initialize when injected as a content script (S-08)
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  installShim();
  try {
    const reqId = Math.random().toString(36).slice(2);
    const onReply = function (e) {
      if (e.source !== window || !e.data || e.data.__ac !== true) return;
      if (e.data.type === 'init_reply' && e.data.reqId === reqId) {
        window.removeEventListener('message', onReply);
        if (e.data.res && e.data.res.ns) {
          installShim(e.data.res);
        }
      }
    };
    window.addEventListener('message', onReply);
    window.postMessage({ __ac: true, type: 'init', reqId }, '*');
  } catch (e) {}
}
