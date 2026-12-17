import { describe, expect, it } from 'vitest'
import { createOriginPolicy, isAllowedHost, isAllowedOrigin } from '../../src/security/originPolicy'
import { loadConfig } from '../../config/default'

const policy = createOriginPolicy([
  'http://127.0.0.1:5002',
  'http://localhost:5002',
  'http://127.0.0.1:5001',
])

describe('origin and host policy', () => {
  it('allows exact origins only', () => {
    expect(isAllowedOrigin(policy, 'http://localhost:5002')).toBe(true)
    // Browsers never send a path or trailing slash in Origin, so one is a mismatch.
    expect(isAllowedOrigin(policy, 'http://localhost:5002/')).toBe(false)
    expect(isAllowedOrigin(policy, 'https://localhost:5002')).toBe(false)
    expect(isAllowedOrigin(policy, 'http://localhost:5003')).toBe(false)
    expect(isAllowedOrigin(policy, 'http://localhost.evil.example:5002')).toBe(false)
    expect(isAllowedOrigin(policy, undefined)).toBe(false)
    expect(isAllowedOrigin(policy, 'null')).toBe(false)
  })

  it('compares hosts case-insensitively and rejects other hosts', () => {
    expect(isAllowedHost(policy, 'LOCALHOST:5002')).toBe(true)
    expect(isAllowedHost(policy, '127.0.0.1:5001')).toBe(true)
    expect(isAllowedHost(policy, '127.0.0.1')).toBe(false)
    expect(isAllowedHost(policy, 'evil.example:5002')).toBe(false)
    expect(isAllowedHost(policy, undefined)).toBe(false)
  })

  it('is derived from the .env ports, so a port change moves the allow-list', () => {
    const config = loadConfig({
      env: { IP_FRONTEND_PORT: '5102', IP_BACKEND_PORT: '5101' },
      envFile: false,
    })
    const derived = createOriginPolicy(config.allowedOrigins)
    expect(isAllowedOrigin(derived, 'http://127.0.0.1:5102')).toBe(true)
    expect(isAllowedOrigin(derived, 'http://localhost:5102')).toBe(true)
    expect(isAllowedOrigin(derived, 'http://127.0.0.1:5002')).toBe(false)
    expect(isAllowedHost(derived, '127.0.0.1:5101')).toBe(true)
  })
})
