/* The address to count a request as.
   Railway's edge replaces X-Real-IP with the connecting client. It also rebuilds
   X-Forwarded-For, but the number of entries and their order are not stable, so the
   last hop is not the client. CF-Connecting-IP is not set by that edge and a client
   can send it. Prefer X-Real-IP. Without it (a direct connection, or the local smoke
   run), use the last X-Forwarded-For hop that looks like an address, then the socket. */

function looksLikeIp(raw) {
  const ip = String(raw || '').trim().replace(/^\[|\]$/g, '').replace(/^::ffff:/i, '')
  if (!ip || ip.length > 45 || /[\s,]/.test(ip)) return ''
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) {
    return ip.split('.').every(n => Number(n) <= 255) ? ip : ''
  }
  if (/^[0-9a-fA-F:]+$/.test(ip) && (ip.match(/:/g) || []).length >= 2) return ip
  return ''
}

/** One address, or '' when the request names none. */
export function clientAddress(req) {
  const headers = req?.headers || {}
  const real = looksLikeIp(headers['x-real-ip'])
  if (real) return real
  const hops = String(headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean)
  for (let i = hops.length - 1; i >= 0; i--) {
    const hop = looksLikeIp(hops[i])
    if (hop) return hop
  }
  return looksLikeIp(req?.socket?.remoteAddress)
}
