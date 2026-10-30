// src/page/bridge.js
// ISOLATED world content script (document_start).
// Relays messages between MAIN-world shim and extension background service worker.
// NEVER trusts container ids from page messages (Invariant I7).

(function () {
  const api = typeof browser !== 'undefined' ? browser : chrome;

  window.addEventListener('message', async (event) => {
    // Only accept messages from the current window and marked with __ac
    if (event.source !== window || !event.data || event.data.__ac !== true) {
      return;
    }

    const { type, value, reqId } = event.data;

    if (type === 'init') {
      try {
        let restoredCid = null;
        try {
          restoredCid = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('__ac_cid') : null;
        } catch (e) {}

        const res = await api.runtime.sendMessage({
          type: 'shim.snapshot',
          url: window.location.href,
          restoredCid,
        });
        if (res && res.container) {
          try {
            if (typeof sessionStorage !== 'undefined' && res.container.id) {
              sessionStorage.setItem('__ac_cid', res.container.id);
            }
          } catch (e) {}
          renderContainerIndicator(res.container, res.flags);
        }
        window.postMessage(
          { __ac: true, type: 'init_reply', reqId, res },
          '*'
        );
      } catch (err) {
        window.postMessage(
          { __ac: true, type: 'init_reply', reqId, res: { ok: false, error: String(err) } },
          '*'
        );
      }
    } else if (type === 'cookieSet') {
      // Forward cookie write to background. Background derives container id from sender.tab (I7)
      api.runtime.sendMessage({
        type: 'shim.cookieSet',
        url: window.location.href,
        value: String(value || ''),
      }).catch(() => {});
    }
  });

  function renderContainerIndicator(container, flags) {
    if (window !== window.top) return;
    if (!container || flags?.showInPageIndicator === false) return;
    if (document.getElementById('__ac_container_root')) return;

    const color = container.colorHex || '#3b82f6';
    const name = container.name || 'Container';
    const icon = container.iconEmoji || '💼';

    // 1. Top accent color line
    const topBar = document.createElement('div');
    topBar.id = '__ac_container_bar';
    topBar.style.cssText = [
      'position: fixed !important',
      'top: 0 !important',
      'left: 0 !important',
      'right: 0 !important',
      'width: 100vw !important',
      'height: 3px !important',
      `background-color: ${color} !important`,
      'z-index: 2147483647 !important',
      'pointer-events: none !important',
      'margin: 0 !important',
      'padding: 0 !important',
      'border: none !important',
    ].join('; ');

    // 2. Container pill badge docked in bottom-right corner (never blocks site profile/nav menus)
    const host = document.createElement('div');
    host.id = '__ac_container_root';
    host.style.cssText = [
      'position: fixed !important',
      'bottom: 16px !important',
      'right: 16px !important',
      'z-index: 2147483646 !important',
      'pointer-events: auto !important',
    ].join('; ');

    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host {
          all: initial;
        }
        .pill {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          background: rgba(18, 18, 22, 0.88);
          backdrop-filter: blur(12px);
          -webkit-backdrop-filter: blur(12px);
          border: 1px solid rgba(255, 255, 255, 0.15);
          box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
          border-radius: 9999px;
          padding: 4px 10px;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          font-size: 11px;
          font-weight: 500;
          color: #f4f4f5;
          user-select: none;
          opacity: 0.75;
          transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
        }
        .pill:hover {
          opacity: 1;
          background: rgba(24, 24, 29, 0.98);
          border-color: ${color};
          box-shadow: 0 6px 20px rgba(0, 0, 0, 0.5), 0 0 12px ${color}50;
          transform: translateY(-2px);
        }
        .dot {
          width: 7px;
          height: 7px;
          border-radius: 50%;
          background-color: ${color};
          flex-shrink: 0;
          box-shadow: 0 0 6px ${color}90;
        }
        .icon {
          font-size: 12px;
          line-height: 1;
        }
        .name {
          max-width: 140px;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
      </style>
      <div class="pill" title="Account Container: ${name} (Isolated cookies & storage)">
        <span class="dot"></span>
        <span class="icon">${icon}</span>
        <span class="name">${name}</span>
      </div>
    `;

    const attach = () => {
      if (document.body) {
        document.body.appendChild(topBar);
        document.body.appendChild(host);
      } else {
        document.addEventListener('DOMContentLoaded', () => {
          if (document.body && !document.getElementById('__ac_container_root')) {
            document.body.appendChild(topBar);
            document.body.appendChild(host);
          }
        });
      }
    };
    attach();

    // 3. Tab title indication with emoji + container name (easy to distinguish 5 tabs of same site)
    const titlePrefix = `${icon} [${name}]`;
    const updateTitle = () => {
      if (document.title && !document.title.startsWith(titlePrefix)) {
        const cleanTitle = document.title.replace(/^([^\s\w\d\[\]]{1,4}\s*)?\[.*?\]\s*/u, '');
        document.title = `${titlePrefix} ${cleanTitle}`;
      }
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', updateTitle);
    } else {
      updateTitle();
    }
    try {
      const titleEl = document.querySelector('title') || document.head;
      if (titleEl && typeof MutationObserver !== 'undefined') {
        const obs = new MutationObserver(() => updateTitle());
        obs.observe(titleEl, { childList: true, subtree: true, characterData: true });
      }
    } catch (e) {}

    // 4. Dynamic Favicon Container Color Dot
    const updateFavicon = () => {
      try {
        const iconEl = document.querySelector('link[rel*="icon"]') || document.createElement('link');
        iconEl.rel = 'icon';
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          try {
            const canvas = document.createElement('canvas');
            canvas.width = 32;
            canvas.height = 32;
            const ctx = canvas.getContext('2d');
            if (!ctx) return;
            ctx.drawImage(img, 0, 0, 32, 32);

            // Draw container color dot in bottom-right corner
            ctx.beginPath();
            ctx.arc(24, 24, 6.5, 0, 2 * Math.PI);
            ctx.fillStyle = '#18181b';
            ctx.fill();

            ctx.beginPath();
            ctx.arc(24, 24, 5, 0, 2 * Math.PI);
            ctx.fillStyle = color;
            ctx.fill();

            iconEl.href = canvas.toDataURL('image/png');
            if (!iconEl.parentNode) document.head.appendChild(iconEl);
          } catch {}
        };
        if (iconEl.href && !iconEl.href.startsWith('data:')) {
          img.src = iconEl.href;
        }
      } catch {}
    };
    if (document.readyState === 'complete') {
      updateFavicon();
    } else {
      window.addEventListener('load', updateFavicon);
    }
  }

  // Signal to MAIN world that bridge is ready
  window.postMessage({ __ac: true, type: 'bridge_ready' }, '*');
})();
