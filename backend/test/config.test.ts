import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ConfigError, loadConfig } from '../config/default'

// All tests pass explicit env + envFile, so the developer's real .env and shell never leak in.
let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'ip-config-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function envFile(contents: string): string {
  const file = path.join(dir, '.env')
  writeFileSync(file, contents)
  return file
}

describe('loadConfig', () => {
  it('uses the 5000-series defaults when nothing is set', () => {
    const cfg = loadConfig({ env: {}, envFile: false })
    expect(cfg.bindHost).toBe('127.0.0.1')
    expect([cfg.backendPort, cfg.frontendPort, cfg.pistonPort, cfg.sttPort, cfg.ttsPort]).toEqual([
      5001, 5002, 5003, 5004, 5005,
    ])
    expect(cfg.backendOrigin).toBe('http://127.0.0.1:5001')
    expect(cfg.pistonUrl).toBe('http://127.0.0.1:5003')
  })

  it('reads overrides from the .env file', () => {
    const cfg = loadConfig({
      env: {},
      envFile: envFile('IP_BACKEND_PORT=5101\nIP_FRONTEND_PORT=5102\n'),
    })
    expect(cfg.backendPort).toBe(5101)
    expect(cfg.frontendPort).toBe(5102)
    expect(cfg.backendOrigin).toBe('http://127.0.0.1:5101')
    expect(cfg.allowedOrigins).toContain('http://127.0.0.1:5102')
    expect(cfg.allowedOrigins).toContain('http://localhost:5102')
  })

  it('lets shell environment beat the .env file', () => {
    const cfg = loadConfig({
      env: { IP_BACKEND_PORT: '5111' },
      envFile: envFile('IP_BACKEND_PORT=5201\n'),
    })
    expect(cfg.backendPort).toBe(5111)
  })

  it('derives service URLs from ports unless overridden', () => {
    const cfg = loadConfig({
      env: { IP_STT_URL: 'http://stt.example:9000' },
      envFile: envFile('IP_PISTON_PORT=5303\n'),
    })
    expect(cfg.pistonUrl).toBe('http://127.0.0.1:5303')
    expect(cfg.sttUrl).toBe('http://stt.example:9000')
    expect(cfg.ttsUrl).toBe('http://127.0.0.1:5005')
  })

  it('treats blank values as unset', () => {
    const cfg = loadConfig({ env: {}, envFile: envFile('IP_STT_PORT=\nIP_BIND_HOST=\n') })
    expect(cfg.sttPort).toBe(5004)
    expect(cfg.bindHost).toBe('127.0.0.1')
  })

  it('rejects two services on the same port and names both variables', () => {
    expect(() => loadConfig({ env: { IP_BACKEND_PORT: '5002' }, envFile: false })).toThrow(
      ConfigError,
    )
    expect(() => loadConfig({ env: { IP_BACKEND_PORT: '5002' }, envFile: false })).toThrow(
      /IP_FRONTEND_PORT.*IP_BACKEND_PORT|IP_BACKEND_PORT.*IP_FRONTEND_PORT/s,
    )
  })

  it('rejects ports outside 1024-65535', () => {
    expect(() => loadConfig({ env: { IP_BACKEND_PORT: '80' }, envFile: false })).toThrow(
      /IP_BACKEND_PORT[\s\S]*must be >= 1024/,
    )
    expect(() => loadConfig({ env: { IP_TTS_PORT: '70000' }, envFile: false })).toThrow(
      /IP_TTS_PORT[\s\S]*must be <= 65535/,
    )
  })

  it('rejects non-numeric ports', () => {
    expect(() => loadConfig({ env: { IP_PISTON_PORT: 'abc' }, envFile: false })).toThrow(
      ConfigError,
    )
  })

  it('uses the isolated runner unless the weaker local one is asked for', () => {
    expect(loadConfig({ env: {}, envFile: false }).codeRunner).toBe('piston')
    expect(loadConfig({ env: { IP_CODE_RUNNER: 'local' }, envFile: false }).codeRunner).toBe(
      'local',
    )
    expect(() => loadConfig({ env: { IP_CODE_RUNNER: 'docker' }, envFile: false })).toThrow(
      ConfigError,
    )
  })

  it('ignores a missing .env file', () => {
    const cfg = loadConfig({ env: {}, envFile: path.join(dir, 'does-not-exist.env') })
    expect(cfg.backendPort).toBe(5001)
  })

  it('expands ~ in IP_DATA_DIR', () => {
    const cfg = loadConfig({ env: { IP_DATA_DIR: '~/ip-test-data' }, envFile: false })
    expect(path.isAbsolute(cfg.dataDir)).toBe(true)
    expect(cfg.dataDir.endsWith(path.join('ip-test-data'))).toBe(true)
  })
})
