// src/core/errors.js

export class AcError extends Error {
  /**
   * @param {'BAD_REQUEST'|'NAME_TAKEN'|'NOT_FOUND'|'UNBOUND_TAB'|'FORBIDDEN_SENDER'|'LIMIT_REACHED'|'INTERNAL'} code
   * @param {string} [message]
   */
  constructor(code, message) {
    super(message || code);
    this.name = 'AcError';
    this.code = code;
  }
}

