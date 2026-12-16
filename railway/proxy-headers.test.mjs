/* Railway's edge replaces X-Real-IP with the client. X-Forwarded-For is rebuilt and its
   order is not the client. CF-Connecting-IP is not set by that edge.
   limitAddress reads CF-Connecting-IP, else the last X-Forwarded-For hop, else X-Real-IP.
   clientIp reads CF-Connecting-IP, else the first hop, else X-Real-IP.
   Both are reproduced here so a header the front still forwards fails the test. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyClientHeaders, clientAddress, proxyHeaders } from './proxy-headers.mjs'

function limitAddress(headers, sock) {
  const xff = String(headers['x-forwarded-for'] || '').split(',').map(v => v.trim()).filter(Boolean)
  return String(headers['cf-connecting-ip'] || '').trim()
    || xff[xff.length - 1]
    || String(headers['x-real-ip'] || '').trim()
    || sock
}
function clientIp(headers, sock) {
  return String(headers['cf-connecting-ip'] || '').trim()
    || String(headers['x-forwarded-for'] || '').split(',')[0].trim()
    || String(headers['x-real-ip'] || '').trim()
    || sock
}

test('X-Real-IP is the client, ahead of X-Forwarded-For and CF-Connecting-IP', () => {
  const req = {
    headers: {
      'x-real-ip': '203.0.113.50',
      'x-forwarded-for': '1.2.3.4, 10.0.0.8',
      'cf-connecting-ip': '198.51.100.9',
      host: 'gym.example',
    },
    socket: { remoteAddress: '10.0.0.5' },
  }
  assert.equal(clientAddress(req), '203.0.113.50')
  const headers = proxyHeaders(req)
  assert.equal(headers['x-forwarded-for'], '203.0.113.50')
  assert.equal(headers['x-real-ip'], undefined)
  assert.equal(headers['cf-connecting-ip'], undefined)
  assert.equal(headers.host, 'gym.example')
  assert.equal(limitAddress(headers, '10.0.0.5'), '203.0.113.50')
  assert.equal(clientIp(headers, '10.0.0.5'), '203.0.113.50')
})

test('without X-Real-IP the last forwarded hop is used, and a bare spoof of the other headers is dropped', () => {
  const forwarded = {
    headers: { 'x-forwarded-for': '1.2.3.4, 203.0.113.50', 'cf-connecting-ip': '198.51.100.9' },
    socket: { remoteAddress: '10.0.0.5' },
  }
  const headers = proxyHeaders(forwarded)
  assert.equal(headers['x-forwarded-for'], '203.0.113.50')
  assert.equal(headers['cf-connecting-ip'], undefined)
  assert.equal(limitAddress(headers, '10.0.0.5'), '203.0.113.50')
  assert.equal(clientIp(headers, '10.0.0.5'), '203.0.113.50')

  const direct = {
    headers: { 'x-real-ip': 'not-an-ip', 'cf-connecting-ip': '198.51.100.9' },
    socket: { remoteAddress: '::ffff:192.0.2.20' },
  }
  const bare = proxyHeaders(direct)
  assert.equal(bare['x-forwarded-for'], '192.0.2.20')
  assert.equal(bare['x-real-ip'], undefined)
  assert.equal(bare['cf-connecting-ip'], undefined)
  assert.equal(clientIp(bare, '10.0.0.5'), '192.0.2.20')
})

test('a request handled here keeps one X-Forwarded-For and drops the spoofable IP headers', () => {
  const req = {
    headers: {
      'x-real-ip': '203.0.113.50',
      'x-forwarded-for': '1.2.3.4, 10.0.0.8',
      'cf-connecting-ip': '198.51.100.9',
      authorization: 'Bearer secret',
    },
    socket: { remoteAddress: '10.0.0.5' },
  }
  applyClientHeaders(req)
  assert.equal(req.headers['x-forwarded-for'], '203.0.113.50')
  assert.equal(req.headers['x-real-ip'], undefined)
  assert.equal(req.headers['cf-connecting-ip'], undefined)
  assert.equal(req.headers.authorization, 'Bearer secret')
  assert.equal(clientAddress(req), '203.0.113.50')
})
