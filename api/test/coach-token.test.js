/* COACH_API_TOKEN: one static bearer for one profile (docs/COACH_API.md).
   Compared in constant time, never logged, and not a session. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tokensEqual, resolveCoachUser, coachFromBearer } from '../coach-token.js';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOKEN = 'coach-token-0123456789abcdef0123456789ab';

test('tokensEqual rejects a different length without throwing', () => {
  assert.equal(tokensEqual('short', TOKEN), false);
  assert.equal(tokensEqual(TOKEN + 'x', TOKEN), false);
  assert.equal(tokensEqual('', TOKEN), false);
  assert.equal(tokensEqual(TOKEN, ''), false);
  assert.equal(tokensEqual(TOKEN, TOKEN), true);
  assert.equal(tokensEqual('coach-token-0123456789abcdef0123456789ac', TOKEN), false);
});

test('resolveCoachUser picks the uid, the only profile, or the earliest', () => {
  const early = { id: 'a', name: 'A', created: '2020-01-01T00:00:00.000Z' };
  const late = { id: 'b', name: 'B', created: '2024-01-01T00:00:00.000Z' };
  const off = { id: 'c', name: 'C', created: '2019-01-01T00:00:00.000Z', disabled: true };
  assert.equal(resolveCoachUser([early, late], 'b').id, 'b');
  assert.equal(resolveCoachUser([early, late], 'missing'), null);
  assert.equal(resolveCoachUser([late], '').id, 'b');
  assert.equal(resolveCoachUser([late, early, off], '').id, 'a');
  assert.equal(resolveCoachUser([off], 'c'), null);
  assert.equal(resolveCoachUser([], ''), null);
});

test('coachFromBearer misses when the env token is unset or wrong', () => {
  const prev = process.env.COACH_API_TOKEN;
  delete process.env.COACH_API_TOKEN;
  try {
    assert.equal(coachFromBearer(TOKEN, [{ id: 'a', created: '2020-01-01' }]), null);
    process.env.COACH_API_TOKEN = TOKEN;
    assert.equal(coachFromBearer('nope', [{ id: 'a', created: '2020-01-01' }]), null);
    assert.equal(coachFromBearer(TOKEN, []).error, 'coach-no-profile');
    const hit = coachFromBearer(TOKEN, [{ id: 'a', name: 'A', created: '2020-01-01' }]);
    assert.equal(hit.user.id, 'a');
    assert.equal(hit.row.scopes.plans, 'apply');
    assert.equal(hit.row.scopes.workouts, 'view');
    assert.equal(hit.row.ephemeral, true);
  } finally {
    if (prev === undefined) delete process.env.COACH_API_TOKEN;
    else process.env.COACH_API_TOKEN = prev;
  }
});

function start(t, { users, token = TOKEN, uid = '' }) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-coach-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users, creds: [], subs: [], invites: [] }));
  fs.writeFileSync(path.join(dataDir, 'state-a.json'), JSON.stringify({ unit: 'kg', routines: [], workouts: [], _rev: 1, _wid: 'w1' }));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost',
      COACH_API_TOKEN: token, COACH_UID: uid, AUDIT_LOG: '0',
    },
  });
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const api = new Promise((resolve, reject) => {
    const give = setTimeout(() => reject(new Error('no port\n' + log)), 20000);
    const look = () => {
      const m = /gym-api on :(\d+)/.exec(log);
      if (m) { clearTimeout(give); resolve(`http://127.0.0.1:${m[1]}`); }
    };
    child.stdout.on('data', look);
    child.once('exit', code => { clearTimeout(give); reject(new Error(`exited ${code}\n${log}`)); });
  });
  return { api, log: () => log, dataDir };
}

test('the coach bearer reads its profile and is not a session', async t => {
  const users = [
    { id: 'b', name: 'Later', created: '2024-01-01T00:00:00.000Z' },
    { id: 'a', name: 'Early', created: '2020-01-01T00:00:00.000Z' },
  ];
  const h = start(t, { users, uid: 'b' });
  const api = await h.api;
  const headers = { Authorization: 'Bearer ' + TOKEN };
  const me = await fetch(api + '/api/token/me', { headers });
  assert.equal(me.status, 200);
  const body = await me.json();
  assert.equal(body.user.id, 'b');
  assert.equal(body.token.scopes.plans, 'apply');
  assert.equal(body.token.name, 'Coach');
  const session = await fetch(api + '/api/me', { headers });
  assert.equal(session.status, 401);
  const nope = await fetch(api + '/api/token/me', { headers: { Authorization: 'Bearer ' + TOKEN.slice(0, -1) + 'x' } });
  assert.equal(nope.status, 401);
  assert.equal(h.log().includes(TOKEN), false);
  const audit = path.join(h.dataDir, 'audit.log');
  if (fs.existsSync(audit)) assert.equal(fs.readFileSync(audit, 'utf8').includes(TOKEN), false);
});

test('with the token unset a bearer is not accepted', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-coach-off-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({
    users: [{ id: 'a', name: 'A', created: '2020-01-01T00:00:00.000Z' }], creds: [], subs: [], invites: [],
  }));
  const env = { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost' };
  delete env.COACH_API_TOKEN;
  const child = spawn(process.execPath, ['server.js'], { cwd: API, stdio: ['ignore', 'pipe', 'pipe'], env });
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const port = await new Promise((resolve, reject) => {
    const give = setTimeout(() => reject(new Error(log)), 20000);
    child.stdout.on('data', () => {
      const m = /gym-api on :(\d+)/.exec(log);
      if (m) { clearTimeout(give); resolve(m[1]); }
    });
  });
  const r = await fetch(`http://127.0.0.1:${port}/api/token/me`, { headers: { Authorization: 'Bearer ' + TOKEN } });
  assert.equal(r.status, 401);
  assert.equal((await r.json()).code, 'token-invalid');
});
