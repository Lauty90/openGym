/* Railway (and any single-container) front: one public port.
   The API listens on 127.0.0.1 only. This process serves the built frontend, proxies /api
   (except /api/coach, which is the coach REST) and serves /mcp with the existing MCP handler.
   docker-compose does not run this file. docs/RAILWAY.md. */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createMcpHandler } from '../mcp/src/http.js'
import { createCoachRest } from '../mcp/src/coach-rest.js'

const ROOT = process.env.OPENGYM_ROOT || '/app'
const API_DIR = process.env.API_DIR || path.join(ROOT, 'api')
const WEB_ROOT = process.env.WEB_ROOT || path.join(ROOT, 'web')
const publicPort = String(process.env.PORT || '8080')
let apiPort = String(process.env.API_PORT || '3000')
if (apiPort === publicPort) apiPort = publicPort === '3001' ? '3002' : '3001'

const domain = String(process.env.RAILWAY_PUBLIC_DOMAIN || '').trim()
const childEnv = {
  ...process.env,
  PORT: apiPort,
  HOST: '127.0.0.1',
  DATA_DIR: process.env.DATA_DIR || '/data',
  TRUST_PROXY: process.env.TRUST_PROXY || '1',
}
if (domain && !process.env.RP_ID) childEnv.RP_ID = domain
if (domain && !process.env.ORIGIN) childEnv.ORIGIN = 'https://' + domain
if (childEnv.ORIGIN && !process.env.ORIGIN) process.env.ORIGIN = childEnv.ORIGIN
if (childEnv.RP_ID && !process.env.RP_ID) process.env.RP_ID = childEnv.RP_ID
process.env.OPENGYM_API_URL = `http://127.0.0.1:${apiPort}`

const CSP = process.env.CONTENT_SECURITY_POLICY
  || "default-src 'self'; script-src 'self' 'sha256-AIZA94+ePJUA1DLGgoFzS0TprL/yucvyXR8PgM9r3Ak='; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' blob: https:; font-src 'self' data:; connect-src 'self' https: http:; worker-src 'self'; manifest-src 'self'; frame-src https://www.youtube-nocookie.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"

const HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer'])
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.mp4': 'video/mp4',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json',
}

function securityHeaders(pathname) {
  const h = {
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': CSP,
  }
  if (pathname.startsWith('/exercise-media/')) h['Cross-Origin-Resource-Policy'] = 'same-origin'
  return h
}

function cacheControl(pathname) {
  if (pathname.startsWith('/assets/')) return 'public, max-age=31536000, immutable'
  if (pathname.startsWith('/exercise-media/')) return 'public, max-age=2592000, immutable'
  if (/\.(png|jpe?g|gif|ico|svg|woff2?|webp|avif|mp4)$/i.test(pathname)) return 'public, max-age=2592000, immutable'
  if (pathname === '/' || pathname.endsWith('.html')) return 'no-cache, must-revalidate'
  if (/\.(js|css|json)$/i.test(pathname)) return 'no-cache, must-revalidate'
  return 'no-cache'
}

function resolveStatic(pathname) {
  let rel
  try { rel = decodeURIComponent(pathname) } catch { return null }
  if (rel.includes('\0')) return null
  const root = path.resolve(WEB_ROOT)
  const full = path.resolve(root, '.' + (rel.startsWith('/') ? rel : '/' + rel))
  if (full !== root && !full.startsWith(root + path.sep)) return null
  return full
}

function serveStatic(req, res, pathname) {
  const file = pathname === '/' ? path.join(WEB_ROOT, 'index.html') : resolveStatic(pathname)
  if (!file) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('bad request')
    return
  }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      const ext = path.extname(pathname)
      if (pathname !== '/' && ext) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...securityHeaders(pathname) })
        res.end('not found')
        return
      }
      const loc = '/' + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '')
      res.writeHead(302, { Location: loc, ...securityHeaders('/') })
      res.end()
      return
    }
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream'
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': cacheControl(pathname), ...securityHeaders(pathname) })
    if (req.method === 'HEAD') { res.end(); return }
    fs.createReadStream(file).pipe(res)
  })
}

function proxy(req, res) {
  const headers = {}
  for (const [k, v] of Object.entries(req.headers)) if (!HOP.has(k)) headers[k] = v
  if (!headers['x-forwarded-for'] && req.socket.remoteAddress) headers['x-forwarded-for'] = req.socket.remoteAddress
  if (!headers['x-forwarded-proto']) headers['x-forwarded-proto'] = 'http'
  const p = http.request({
    hostname: '127.0.0.1', port: apiPort, path: req.url, method: req.method, headers,
  }, upstream => {
    res.writeHead(upstream.statusCode || 502, upstream.headers)
    upstream.pipe(res)
  })
  p.setTimeout(30 * 60 * 1000, () => p.destroy())
  p.on('error', () => {
    if (res.headersSent) return
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify({ error: 'api unavailable' }))
  })
  req.pipe(p)
}

const mcp = createMcpHandler({ apiUrl: process.env.OPENGYM_API_URL })
const coach = createCoachRest({ apiUrl: process.env.OPENGYM_API_URL })

const server = http.createServer((req, res) => {
  let url
  try { url = new URL(req.url, 'http://x') } catch {
    res.writeHead(400, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: 'bad request' }))
    return
  }
  const pathname = url.pathname.replace(/\/+$/, '') || '/'
  const done = fn => { fn(req, res).catch(e => { console.error(e?.message || e); if (!res.headersSent) { res.writeHead(500); res.end() } }) }
  if (pathname === '/mcp' || pathname === '/mcp/health') return done(mcp)
  if (pathname.startsWith('/api/coach')) return done(coach)
  if (pathname.startsWith('/api') || pathname.startsWith('/.well-known')) return proxy(req, res)
  return serveStatic(req, res, pathname)
})
server.requestTimeout = 30 * 60 * 1000
server.headersTimeout = 60000

let stopping = false
const child = spawn(process.execPath, ['server.js'], { cwd: API_DIR, env: childEnv, stdio: 'inherit' })
child.on('exit', (code, signal) => {
  if (stopping) return
  console.error(`api exited (${signal || code})`)
  process.exit(code == null ? 1 : code)
})

function stop(signal) {
  if (stopping) return
  stopping = true
  child.kill(signal)
  server.close()
  setTimeout(() => process.exit(0), 8000).unref()
}
process.on('SIGTERM', () => stop('SIGTERM'))
process.on('SIGINT', () => stop('SIGINT'))

async function waitForApi() {
  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    if (child.exitCode != null) return false
    try {
      const r = await fetch(`http://127.0.0.1:${apiPort}/api/health`)
      if (r.status) return true
    } catch { /* not up yet */ }
    await new Promise(r => setTimeout(r, 200))
  }
  return false
}

const coachOn = String(process.env.COACH_API_TOKEN || '').trim().length > 0
if (coachOn && String(process.env.COACH_API_TOKEN || '').trim().length < 16) {
  console.warn('COACH_API_TOKEN is shorter than 16 characters; use a long random secret')
}
console.log(`opengym front on :${publicPort} (origin=${childEnv.ORIGIN || 'unset'}, rp=${childEnv.RP_ID || 'unset'}, coach=${coachOn ? 'on' : 'off'})`)
if (!childEnv.ORIGIN || !childEnv.RP_ID) console.warn('Set ORIGIN and RP_ID to the public https host so passkeys work (docs/RAILWAY.md)')

if (!await waitForApi()) {
  console.error('api did not become healthy')
  process.exit(1)
}
server.listen(Number(publicPort), '0.0.0.0', () => {
  console.log(`listening on :${server.address().port}`)
})
