/* Same compare as api/coach-token.js. The MCP package cannot import the api, so the few lines
   live twice: a bearer is accepted here only so it can be checked again by the api. */
import crypto from 'node:crypto'

/** Constant-time string compare. False when `expected` is empty. */
export function tokensEqual(presented, expected) {
  const b = Buffer.from(String(expected ?? ''), 'utf8')
  if (b.length === 0) return false
  const a = Buffer.from(String(presented ?? ''), 'utf8')
  const len = Math.max(a.length, b.length)
  const aa = Buffer.alloc(len)
  const bb = Buffer.alloc(len)
  a.copy(aa)
  b.copy(bb)
  return crypto.timingSafeEqual(aa, bb) && a.length === b.length
}
