/* Headers the Railway front forwards to the API.
   limitAddress (TRUST_PROXY) believes CF-Connecting-IP, then the last X-Forwarded-For hop,
   then X-Real-IP. clientIp believes CF-Connecting-IP, then the first hop, then X-Real-IP.
   Railway's edge replaces X-Real-IP with the client and rebuilds X-Forwarded-For without a
   stable order, so the client address is X-Real-IP when it is present. That one address is
   the only X-Forwarded-For entry sent on. X-Real-IP and CF-Connecting-IP are not forwarded. */
import { clientAddress } from '../mcp/src/client-address.js'

export { clientAddress }

const HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer'])
const SPOOFABLE = new Set(['x-forwarded-for', 'x-real-ip', 'cf-connecting-ip'])

/** A copy of the request headers safe to send to the API under TRUST_PROXY. */
export function proxyHeaders(req) {
  const headers = {}
  for (const [k, v] of Object.entries(req.headers || {})) {
    if (HOP.has(k) || SPOOFABLE.has(k)) continue
    headers[k] = v
  }
  const ip = clientAddress(req)
  if (ip) headers['x-forwarded-for'] = ip
  if (!headers['x-forwarded-proto']) headers['x-forwarded-proto'] = 'http'
  return headers
}

/** Replace the request's IP headers with the sanitized set. /mcp and /api/coach are
 *  handled in this process, so they never see the client's X-Forwarded-For or CF-Connecting-IP. */
export function applyClientHeaders(req) {
  req.headers = proxyHeaders(req)
  return req
}
