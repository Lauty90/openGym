/* REST in front of the MCP tools (docs/COACH_API.md). Off unless COACH_API_TOKEN is set.
   Writes and reads go through the same handlers the MCP server registers, which save via the
   api's scoped token routes. The bearer is checked here and again by the api. It is never logged. */
import { ALL_TOOLS } from './server.js'
import { withProfile } from './state.js'
import { createRemoteProfile } from './remote.js'
import { tokensEqual } from './tokens-equal.js'

const TOOLS = Object.fromEntries(ALL_TOOLS.map(t => [t.name, t]))

/** Same window as the MCP handler's refused-bearer counter (http.js): 30 misses a minute. */
function windowCounter(max, ms, now = Date.now) {
  const m = new Map()
  return {
    take(key) {
      let e = m.get(key)
      if (!e || now() - e.start >= ms) { e = { start: now(), n: 0 }; if (m.size > 10000) m.clear() }
      e.n++
      m.set(key, e)
      return e.n > max ? Math.max(1, Math.ceil((e.start + ms - now()) / 1000)) : 0
    },
  }
}

const clientOf = req => String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',').pop().trim() || 'unknown'

function coachSecret() {
  return String(process.env.COACH_API_TOKEN || '').trim()
}

function send(res, status, body, headers = {}) {
  const extra = status === 429 && !headers['Retry-After'] ? { 'Retry-After': '60' } : {}
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra, ...headers })
  res.end(JSON.stringify(body))
}

function bearer(req) {
  const auth = String(req.headers.authorization || '')
  return auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
}

function num(v) {
  if (v == null || v === '') return undefined
  const n = Number(v)
  return Number.isFinite(n) ? n : undefined
}

function clean(obj) {
  const out = {}
  for (const [k, v] of Object.entries(obj)) if (v !== undefined && v !== '') out[k] = v
  return out
}

function readJson(req, max = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    if (req.method === 'GET' || req.method === 'HEAD') return resolve({})
    const chunks = []
    let size = 0
    req.on('data', d => {
      size += d.length
      if (size > max) { reject(Object.assign(new Error('body too large'), { status: 413 })); req.destroy(); return }
      chunks.push(d)
    })
    req.on('end', () => {
      if (!chunks.length) return resolve({})
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) }
      catch { reject(Object.assign(new Error('invalid json'), { status: 400 })) }
    })
    req.on('error', reject)
  })
}

function statusOf(result, err) {
  if (err) {
    if (err.status) return err.status
    if (err.code === 'ENOENT') return 404
    if (err.code === 'EAUTH') return 401
    if (err.code === 'ERATE') return 429
    if (err.code === 'ECONFLICT') return 409
    return 400
  }
  if (result && result.conflict) return 409
  if (result && result.saved === false && result.problems) return 422
  return 200
}

/** Request handler for /api/coach/*. `fetchImpl` is for tests. */
export function createCoachRest({ apiUrl = process.env.OPENGYM_API_URL || 'http://127.0.0.1:3000', fetchImpl, now = Date.now } = {}) {
  const base = String(apiUrl).replace(/\/+$/, '')
  const refused = windowCounter(30, 60000, now)

  async function call(name, params) {
    const token = coachSecret()
    const remote = createRemoteProfile({ base, token, scoped: true }, fetchImpl ? { fetchImpl } : {})
    await remote.refresh()
    return withProfile(remote.snapshot(), () => TOOLS[name].handler(params || {}))
  }

  return async function handle(req, res) {
    const url = new URL(req.url, 'http://x')
    const path = (url.pathname.replace(/\/+$/, '') || '/')
    if (path !== '/api/coach' && !path.startsWith('/api/coach/')) return send(res, 404, { error: 'not found' })
    const secret = coachSecret()
    if (!secret) return send(res, 404, { error: 'coach api is off' })
    if (!tokensEqual(bearer(req), secret)) {
      const wait = refused.take(clientOf(req))
      if (wait) return send(res, 429, { error: 'too many refused requests, try again later' }, { 'Retry-After': String(wait) })
      return send(res, 401, { error: 'token not accepted', code: 'token-invalid' }, { 'WWW-Authenticate': 'Bearer error="invalid_token"' })
    }

    const q = url.searchParams
    const parts = path.split('/')
    // /api/coach/<collection>[/<id>]
    const collection = parts[3] || ''
    const id = parts[4] ? decodeURIComponent(parts[4]) : ''
    if (parts.length > 5) return send(res, 404, { error: 'not found' })

    let tool, params
    try {
      if (collection === 'exercises' && !id && req.method === 'GET') {
        tool = 'search_exercises'
        params = clean({
          query: q.get('query') || q.get('q') || undefined,
          body_part: q.get('body_part') || undefined,
          equipment: q.get('equipment') || undefined,
          category: q.get('category') || undefined,
          limit: num(q.get('limit')),
        })
      } else if (collection === 'routines' && !id && req.method === 'GET') {
        tool = 'list_routines'
        params = {}
      } else if (collection === 'routines' && !id && req.method === 'POST') {
        tool = 'create_routine'
        params = await readJson(req)
      } else if (collection === 'routines' && id && req.method === 'GET') {
        tool = 'get_routine'
        params = { routine_id: id }
      } else if (collection === 'routines' && id && (req.method === 'PATCH' || req.method === 'PUT')) {
        tool = 'update_routine'
        params = { ...(await readJson(req)), routine_id: id }
      } else if (collection === 'routines' && id && req.method === 'DELETE') {
        tool = 'delete_routine'
        const body = await readJson(req)
        const rev = body.expected_revision != null ? body.expected_revision : num(q.get('expected_revision'))
        params = {
          routine_id: id,
          confirm: body.confirm === true || q.get('confirm') === 'true' ? true : false,
          ...(rev != null ? { expected_revision: rev } : {}),
        }
      } else if (collection === 'workouts' && !id && req.method === 'GET') {
        tool = 'list_workouts'
        params = clean({ from: q.get('from') || undefined, to: q.get('to') || undefined, limit: num(q.get('limit')) })
      } else if (collection === 'workouts' && id && req.method === 'GET') {
        tool = 'get_workout'
        params = { workout_id: id }
      } else if (collection === 'progress' && !id && req.method === 'GET') {
        const exercise = q.get('exercise') || q.get('exercise_id')
        if (exercise) {
          tool = 'estimate_1rm'
          params = clean({ exercise_id: exercise, formula: q.get('formula') || undefined })
        } else if (q.get('from') || q.get('to')) {
          tool = 'muscle_balance'
          params = clean({ from: q.get('from') || undefined, to: q.get('to') || undefined })
        } else {
          return send(res, 400, { error: 'pass from and to, or exercise', code: 'missing' })
        }
      } else if (collection === 'exercises' || collection === 'routines' || collection === 'workouts' || collection === 'progress') {
        return send(res, 405, { error: 'method not allowed' }, { Allow: 'GET, POST, PUT, PATCH, DELETE' })
      } else {
        return send(res, 404, { error: 'not found' })
      }

      const result = await call(tool, params)
      return send(res, statusOf(result, null), result == null ? {} : result)
    } catch (e) {
      if (e?.status === 413 || e?.status === 400) return send(res, e.status, { error: e.message })
      const code = e?.code || 'ERROR'
      return send(res, statusOf(null, e), { error: String(e?.message || 'request failed').slice(0, 400), code })
    }
  }
}
