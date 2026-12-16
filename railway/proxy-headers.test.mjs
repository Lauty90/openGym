/* A client must not pick the address the API counts or logs.
   limitAddress reads CF-Connecting-IP, else the last X-Forwarded-For hop, else X-Real-IP.
   clientIp reads CF-Connecting-IP, else the first hop, else X-Real-IP.
   Both are reproduced here so a header the front still forwards fails the test. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clientAddress, proxyHeaders } from './proxy-headers.mjs'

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

test('a spoofed prefix, X-Real-IP and CF-Connecting-IP do not replace the edge hop', () => {
  const req = {
    headers: {
      'x-forwarded-for': '1.2.3.4, 203.0.113.50',
      'x-real-ip': '198.51.100.8',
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
  assert.notEqual(limitAddress(headers, '10.0.0.5'), '1.2.3.4')
  assert.notEqual(clientIp(headers, '10.0.0.5'), '1.2.3.4')
})

test('with no forwarded header the socket peer is the client, and spoofed IP headers are still dropped', () => {
  const req = {
    headers: {
      'x-real-ip': '1.2.3.4',
      'cf-connecting-ip': '198.51.100.9',
    },
    socket: { remoteAddress: '::ffff:192.0.2.20' },
  }
  const headers = proxyHeaders(req)
  assert.equal(headers['x-forwarded-for'], '192.0.2.20')
  assert.equal(headers['x-real-ip'], undefined)
  assert.equal(headers['cf-connecting-ip'], undefined)
  assert.equal(limitAddress(headers, '10.0.0.5'), '192.0.2.20')
  assert.equal(clientIp(headers, '10.0.0.5'), '192.0.2.20')
})
