/* Headers the Railway front forwards to the API.
   limitAddress (TRUST_PROXY) believes CF-Connecting-IP, then the last X-Forwarded-For hop.
   clientIp believes CF-Connecting-IP, then the first hop. A client can set all three, so this
   keeps one address: the last hop Railway's edge appended, or the socket peer when there is
   no forwarded header (a direct connection, or a local smoke run). X-Real-IP and
   CF-Connecting-IP are dropped. The kept address is the only X-Forwarded-For entry, so both
   readers see it and nothing the client chose. */

const HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer'])
const SPOOFABLE = new Set(['x-forwarded-for', 'x-real-ip', 'cf-connecting-ip'])

/** The address to count this request as. */
export function clientAddress(req) {
  const xff = String(req?.headers?.['x-forwarded-for'] || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
  const hop = xff.length ? xff[xff.length - 1] : String(req?.socket?.remoteAddress || '')
  return hop.replace(/^::ffff:/, '').trim()
}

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
