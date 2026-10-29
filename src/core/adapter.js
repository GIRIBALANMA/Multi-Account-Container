// src/core/adapter.js
import { makeChromiumAdapter } from '../adapters/chromium/index.js';

/**
 * Creates the IsolationAdapter for the current platform.
 * Per Brave-specific plan: returns ChromiumAdapter only, keeping interface unchanged.
 *
 * @param {object} api browser / chrome extension API
 * @param {object} deps adapter dependencies
 * @returns {import('../adapters/chromium/index.js').IsolationAdapter}
 */
export function createAdapter(api, deps) {
  return makeChromiumAdapter(api, deps);
}

