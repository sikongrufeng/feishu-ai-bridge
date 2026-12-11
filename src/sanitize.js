'use strict';

const SENSITIVE_PREFIXES = [
  '/users/', '/home/', 'password', 'passwd', 'secret', 'token', 'api_key', 'sk-', 'bearer ',
];

/**
 * Redacts credentials, API keys, DSN passwords, Bearer tokens, and host home paths
 * from outbound messages and error strings.
 */
function sanitize(text, { extraSecrets = [] } = {}) {
  let s = String(text ?? '');
  for (const sec of extraSecrets) {
    if (sec && String(sec).length >= 6) {
      s = s.split(String(sec)).join('***');
    }
  }
  return s
    .replace(/:\/\/[^@\s]+:[^@\s]+@/g, '://***@')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, '***')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***')
    .replace(/(["'](?:password|passwd|secret|token|api[_-]?key|access[_-]?key)["']\s*:\s*)(["'])(?:\\.|(?!\2).)*\2/gi, '$1$2***$2')
    .replace(/(password|passwd|secret|token|api[_-]?key|access[_-]?key)(\s*[=:]\s*)[^,;，；\s]+/gi, '$1$2***')
    .replace(/\/(?:Users|home)\/[\w.-]+/g, '~');
}

/**
 * Streaming chunk boundary guard: returns true if the tail of a buffered chunk
 * might be the prefix of a sensitive token or local path that completes in the next chunk.
 */
function tailMayContinue(chunk) {
  const low = String(chunk ?? '').toLowerCase();
  return SENSITIVE_PREFIXES.some((w) => {
    for (let k = 1; k <= w.length; k++) {
      if (low.endsWith(w.slice(0, k))) return true;
    }
    return false;
  })
    || /\/(?:users|home)\/[\w.-]*$/.test(low)
    || /(?:password|passwd|secret|token|api_key)["']?\s*(?:[=:]\s*["']?[\w.~+/=-]*)?$/.test(low)
    || /\bsk-[\w-]*$/.test(low)
    || /\bbearer\s+[\w.~+/=-]*$/.test(low);
}

/**
 * Escapes <untrusted_data> / </untrusted_data> tags inside quoted messages
 * to prevent prompt-injection tag breakout.
 */
function escapeUntrusted(text, maxLen = 1200) {
  return String(text ?? '')
    .slice(0, maxLen)
    .replace(/<\s*(\/?)\s*untrusted_data\s*>/gi, '&lt;$1untrusted_data&gt;');
}

module.exports = { sanitize, tailMayContinue, escapeUntrusted };
