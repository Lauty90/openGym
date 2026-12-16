import { describe, expect, test } from 'vitest'
import { clientAddress } from '../src/client-address.js'

describe('clientAddress', () => {
  test('prefers X-Real-IP over X-Forwarded-For and the socket', () => {
    const req = {
      headers: { 'x-real-ip': '203.0.113.50', 'x-forwarded-for': '1.2.3.4, 10.0.0.8' },
      socket: { remoteAddress: '10.0.0.5' },
    }
    expect(clientAddress(req)).toBe('203.0.113.50')
  })

  test('uses the last forwarded hop when X-Real-IP is absent, then the socket', () => {
    expect(clientAddress({
      headers: { 'x-forwarded-for': '1.2.3.4, 203.0.113.50' },
      socket: { remoteAddress: '10.0.0.5' },
    })).toBe('203.0.113.50')
    expect(clientAddress({
      headers: { 'x-real-ip': 'not-an-ip', 'cf-connecting-ip': '198.51.100.9' },
      socket: { remoteAddress: '::ffff:192.0.2.20' },
    })).toBe('192.0.2.20')
  })
})
