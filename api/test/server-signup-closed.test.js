/* CLOSED_SIGNUP=1: the first profile can still be created. After that, new profiles are refused
   and sign-in keeps working. Off, the routes behave as before. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function start(t, { users, extra = {} }) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-closed-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users, creds: [], subs: [], invites: [] }));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost',
      CLOSED_SIGNUP: '1', ...extra,
    },
  });
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const api = new Promise((resolve, reject) => {
    const give = setTimeout(() => reject(new Error('no port\n' + log)), 20000);
    child.stdout.on('data', () => {
      const m = /gym-api on :(\d+)/.exec(log);
      if (m) { clearTimeout(give); resolve(`http://127.0.0.1:${m[1]}`); }
    });
    child.once('exit', code => { clearTimeout(give); reject(new Error(`exited ${code}\n${log}`)); });
  });
  return api;
}
const post = (api, p, body) => fetch(api + p, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

test('an existing profile can sign in and cannot be joined by a new one', async t => {
  const api = await start(t, { users: [{ id: 'u1', name: 'Ana', created: '2020-01-01T00:00:00.000Z' }] });
  const cfg = await (await fetch(api + '/api/config')).json();
  assert.equal(cfg.signup_closed, true);
  const reg = await post(api, '/api/register/options', { name: 'Stranger' });
  assert.equal(reg.status, 403);
  assert.equal((await reg.json()).code, 'signup-closed');
  const login = await post(api, '/api/login/options', {});
  assert.equal(login.status, 200);
  assert.ok((await login.json()).options);
});

test('the first profile can still be created', async t => {
  const api = await start(t, { users: [] });
  const cfg = await (await fetch(api + '/api/config')).json();
  assert.equal(cfg.signup_closed, undefined);
  const reg = await post(api, '/api/register/options', { name: 'Ana' });
  assert.equal(reg.status, 200);
  assert.ok((await reg.json()).cid);
});

test('password signup is closed the same way', async t => {
  const api = await start(t, {
    users: [{ id: 'u1', name: 'Ana', created: '2020-01-01T00:00:00.000Z' }],
    extra: { PASSWORD_LOGIN: '1' },
  });
  const reg = await post(api, '/api/register/password', { name: 'Bo', password: 'correct horse battery staple' });
  assert.equal(reg.status, 403);
  assert.equal((await reg.json()).code, 'signup-closed');
});
