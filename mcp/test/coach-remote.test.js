// Coach bearer against the real api: REST create/update/delete and MCP tools/list.
// The token is the same string the api was given. It must not appear in the api log.
import { describe, test, expect, beforeAll, afterAll } from 'vitest'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'api')
const HAVE_API = fs.existsSync(path.join(API, 'node_modules', '@simplewebauthn', 'server'))
if (!HAVE_API && process.env.CI) throw new Error('api/node_modules is missing: run `npm ci` in api/ before the MCP tests in CI')

const TOKEN = 'coach-token-0123456789abcdef0123456789ab'
const DOC = {
  unit: 'kg', restSec: 120, routines: [], week: {}, customEx: [], exWeights: {},
  workouts: [{
    id: 'w-old', d: '2026-10-13', start: 1760371200000, end: 1760374800000,
    routineIds: [], routineId: null, name: 'Push', prs: [],
    entries: [{ id: '0025', sets: [{ w: 60, r: 8, done: true }], topW: 60, target: null }],
  }],
  _rev: 1, _wid: 'w-seed', _ts: 1,
}

let child, dataDir, apiBase, server, base, log = ''

async function listen(handler) {
  const s = http.createServer((req, res) => handler(req, res).catch(e => {
    if (!res.headersSent) { res.writeHead(500); res.end(String(e?.message || e)) }
  }))
  await new Promise(r => s.listen(0, '127.0.0.1', r))
  return s
}

describe.skipIf(!HAVE_API)('coach token over REST and MCP', () => {
  beforeAll(async () => {
    delete process.env.OPENGYM_DATA
    delete process.env.OPENGYM_UID
    process.env.COACH_API_TOKEN = TOKEN
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-coach-remote-'))
    fs.writeFileSync(path.join(dataDir, 'secret'), crypto.randomBytes(32).toString('hex'), { mode: 0o600 })
    fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({
      users: [{ id: 'u1', name: 'Ana', created: '2020-01-01T00:00:00.000Z' }], creds: [], subs: [], invites: [],
    }))
    fs.writeFileSync(path.join(dataDir, 'state-u1.json'), JSON.stringify(DOC))
    child = spawn(process.execPath, ['server.js'], {
      cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost',
        COACH_API_TOKEN: TOKEN, AUDIT_LOG: '0',
      },
    })
    child.stdout.on('data', d => { log += d })
    child.stderr.on('data', d => { log += d })
    const port = await new Promise((resolve, reject) => {
      const give = setTimeout(() => reject(new Error('server never announced a port:\n' + log)), 20000)
      child.stdout.on('data', () => {
        const m = /gym-api on :(\d+)/.exec(log)
        if (m) { clearTimeout(give); resolve(m[1]) }
      })
      child.once('exit', code => { clearTimeout(give); reject(new Error(`server exited (${code}):\n${log}`)) })
    })
    apiBase = `http://127.0.0.1:${port}`
    const { createCoachRest } = await import('../src/coach-rest.js')
    const { createMcpHandler } = await import('../src/http.js')
    const rest = createCoachRest({ apiUrl: apiBase })
    const mcp = createMcpHandler({ apiUrl: apiBase, allowedOrigins: [] })
    server = await listen(async (req, res) => {
      const p = new URL(req.url, 'http://x').pathname
      if (p.startsWith('/api/coach')) return rest(req, res)
      return mcp(req, res)
    })
    base = `http://127.0.0.1:${server.address().port}`
  }, 30000)

  afterAll(() => {
    delete process.env.COACH_API_TOKEN
    child?.kill('SIGKILL')
    server?.close()
    if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true })
  })

  const auth = token => ({ Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' })
  const get = (p, token = TOKEN) => fetch(base + p, { headers: auth(token) })
  const send = (method, p, body, token = TOKEN) => fetch(base + p, {
    method, headers: auth(token), body: body == null ? undefined : JSON.stringify(body),
  })

  test('search, history, create, update and delete a routine', async () => {
    const found = await (await get('/api/coach/exercises?q=bench&limit=3')).json()
    expect(found.exercises.length).toBeGreaterThan(0)
    expect(found.exercises[0].id).toBeTruthy()

    const sessions = await (await get('/api/coach/workouts?from=2026-10-01&to=2026-10-31')).json()
    expect(sessions.matching_count).toBe(1)
    expect(sessions.workouts[0].id).toBe('w-old')
    const one = await (await get('/api/coach/workouts/w-old')).json()
    expect(one.date || one.workout?.date || one.id).toBeTruthy()

    const progress = await (await get('/api/coach/progress?from=2026-10-01&to=2026-10-31')).json()
    expect(progress.muscles || progress.period || progress.from).toBeTruthy()

    const made = await send('POST', '/api/coach/routines', {
      name: 'Smoke Push',
      exercises: [{ exercise: '0025', sets: 3, reps: 8, weight: 60, rest_sec: 90, note: 'pause' }],
    })
    expect(made.status).toBe(200)
    const created = await made.json()
    expect(created.saved).toBe(true)
    const id = created.routine.id
    const rev = created.revision

    const list = await (await get('/api/coach/routines')).json()
    expect(list.routines.map(r => r.name)).toContain('Smoke Push')

    const renamed = await send('PATCH', '/api/coach/routines/' + id, { name: 'Push day', expected_revision: rev })
    expect(renamed.status).toBe(200)
    const after = await renamed.json()
    expect(after.saved).toBe(true)
    expect(after.routine.name).toBe('Push day')

    const gone = await send('DELETE', `/api/coach/routines/${id}?confirm=true&expected_revision=${after.revision}`)
    expect(gone.status).toBe(200)
    expect((await gone.json()).saved).toBe(true)

    const left = await (await get('/api/coach/routines')).json()
    expect(left.routines.map(r => r.id)).not.toContain(id)
  })

  test('a wrong bearer is refused and the token is not logged', async () => {
    const rest = await get('/api/coach/routines', 'not-the-token')
    expect(rest.status).toBe(401)
    const mcp = await fetch(base + '/mcp', {
      method: 'POST',
      headers: { Authorization: 'Bearer not-the-token', 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '0' } } }),
    })
    expect(mcp.status).toBe(401)
    expect(log.includes(TOKEN)).toBe(false)
  })

  test('MCP lists create_routine for the coach token', async () => {
    const init = await fetch(base + '/mcp', {
      method: 'POST',
      headers: { ...auth(TOKEN), Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '0' } } }),
    })
    expect(init.status).toBe(200)
    const list = await fetch(base + '/mcp', {
      method: 'POST',
      headers: { ...auth(TOKEN), Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    })
    expect(list.status).toBe(200)
    const body = await list.json()
    const names = (body.result?.tools || []).map(t => t.name)
    expect(names).toContain('create_routine')
    expect(names).toContain('search_exercises')
    expect(names).toContain('list_workouts')
    expect(names).not.toContain('log_workout')
  })

  test('thirty wrong bearers a minute are refused, then 429', async () => {
    const { createCoachRest } = await import('../src/coach-rest.js')
    const s = await listen(createCoachRest({ apiUrl: apiBase }))
    const url = `http://127.0.0.1:${s.address().port}/api/coach/routines`
    try {
      for (let i = 0; i < 30; i++) {
        const r = await fetch(url, { headers: { Authorization: 'Bearer wrong-' + i } })
        expect(r.status).toBe(401)
      }
      const blocked = await fetch(url, { headers: { Authorization: 'Bearer wrong-again' } })
      expect(blocked.status).toBe(429)
      expect(blocked.headers.get('retry-after')).toBeTruthy()
      const ok = await fetch(url, { headers: auth(TOKEN) })
      expect(ok.status).toBe(200)
    } finally {
      s.close()
    }
  })

  test('with the token unset the REST routes are off', async () => {
    const { createCoachRest } = await import('../src/coach-rest.js')
    delete process.env.COACH_API_TOKEN
    const s = await listen(createCoachRest({ apiUrl: apiBase }))
    try {
      const r = await fetch(`http://127.0.0.1:${s.address().port}/api/coach/routines`, {
        headers: { Authorization: 'Bearer ' + TOKEN },
      })
      expect(r.status).toBe(404)
    } finally {
      process.env.COACH_API_TOKEN = TOKEN
      s.close()
    }
  })
})
