// src/core/messaging.js
import { AcError } from './errors.js';

const UI_ONLY_TYPES = new Set(['containers.list']);
const BRIDGE_ONLY_TYPES = new Set(['shim.snapshot', 'shim.cookieSet']);

export function makeRouter(handlers = {}, { extensionId } = {}) {
  const extensionOrigin = extensionId ? `chrome-extension://${extensionId}` : null;
  const mozExtensionOrigin = extensionId ? `moz-extension://${extensionId}` : null;

  function isUiSender(sender) {
    if (!sender) return false;
    const url = sender.url || '';
    if (extensionOrigin && url.startsWith(extensionOrigin)) return true;
    if (mozExtensionOrigin && url.startsWith(mozExtensionOrigin)) return true;
    if (!sender.tab && (url.startsWith('chrome-extension://') || url.startsWith('moz-extension://'))) {
      return true;
    }
    return false;
  }

  function isBridgeSender(sender) {
    return !!(sender && sender.tab && typeof sender.tab.id === 'number');
  }

  return async function router(msg, sender = {}) {
    try {
      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string' || !msg.type.trim()) {
        return {
          ok: false,
          error: { code: 'BAD_REQUEST', message: 'Invalid message format' },
        };
      }

      const type = msg.type.trim();

      // Check sender permissions
      if (UI_ONLY_TYPES.has(type)) {
        if (!isUiSender(sender)) {
          return {
            ok: false,
            error: { code: 'FORBIDDEN_SENDER', message: 'Operation restricted to UI extension pages' },
          };
        }
      } else if (BRIDGE_ONLY_TYPES.has(type)) {
        if (!isBridgeSender(sender)) {
          return {
            ok: false,
            error: { code: 'FORBIDDEN_SENDER', message: 'Operation restricted to content script bridge' },
          };
        }
      } else {
        // General messages: must come from either UI or Bridge
        if (!isUiSender(sender) && !isBridgeSender(sender)) {
          return {
            ok: false,
            error: { code: 'FORBIDDEN_SENDER', message: 'Untrusted message sender' },
          };
        }
      }

      const handler = handlers[type];
      if (typeof handler !== 'function') {
        return {
          ok: false,
          error: { code: 'BAD_REQUEST', message: `Unknown message type: ${type}` },
        };
      }

      // Handlers receive payload and sender
      const result = await handler(msg, sender);
      return {
        ok: true,
        data: result !== undefined ? result : {},
      };
    } catch (err) {
      if (err instanceof AcError) {
        return {
          ok: false,
          error: { code: err.code, message: err.message },
        };
      }
      return {
        ok: false,
        error: { code: 'INTERNAL', message: 'Internal error' },
      };
    }
  };
}

