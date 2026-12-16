/* Same compare as api/coach-token.js. The MCP package cannot import the api, so the few lines
   live twice: a bearer is accepted here only so it can be checked again by the api. */
import crypto from 'node:crypto'

/** Constant-time compare of the SHA-256 of both strings, so a length check cannot
 *  leak how long the secret is. The same function is in api/coach-token.js (this
 *  package cannot import the api). False when `expected` is empty. */
export function tokensEqual(presented, expected) {
  const exp = String(expected ?? '')
  if (exp.length === 0) return false
  const ha = crypto.createHash('sha256').update(String(presented ?? ''), 'utf8').digest()
  const hb = crypto.createHash('sha256').update(exp, 'utf8').digest()
  return crypto.timingSafeEqual(ha, hb)
}
