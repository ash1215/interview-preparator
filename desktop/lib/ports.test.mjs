import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, it } from 'node:test'
import {
  effectivePorts,
  isPortListening,
  parseEnvText,
  portEnv,
  readPortDefaults,
  readSavedPorts,
  validatePorts,
  withHiddenPorts,
  writeSavedPorts,
} from './ports.mjs'

let dir

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'ip-desktop-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const EXAMPLE = `# comment
IP_BACKEND_PORT=5001    # Express
IP_FRONTEND_PORT=5002
IP_PISTON_PORT=5003
IP_STT_PORT=5004
IP_TTS_PORT=5005
`

describe('parseEnvText', () => {
  it('reads values, drops trailing comments and quotes', () => {
    const parsed = parseEnvText('A=1 # note\nB="two # kept"\nexport C=3\n# D=4\n\nnot a line')
    assert.deepEqual(parsed, { A: '1', B: 'two # kept', C: '3' })
  })
})

describe('readPortDefaults', () => {
  it('reads .env.example, and .env wins over it', () => {
    writeFileSync(path.join(dir, '.env.example'), EXAMPLE)
    assert.equal(readPortDefaults(dir).backendPort, 5001)
    writeFileSync(path.join(dir, '.env'), 'IP_BACKEND_PORT=5101\n')
    const ports = readPortDefaults(dir)
    assert.equal(ports.backendPort, 5101)
    assert.equal(ports.sttPort, 5004)
  })

  it('names the missing variable instead of guessing a port', () => {
    writeFileSync(path.join(dir, '.env.example'), 'IP_BACKEND_PORT=5001\n')
    assert.throws(() => readPortDefaults(dir), /IP_PISTON_PORT is not set/)
  })
})

describe('saved ports', () => {
  it('round-trips only the visible ports', () => {
    const file = path.join(dir, 'nested', 'ports.json')
    writeSavedPorts(file, {
      backendPort: 6001,
      pistonPort: 6003,
      sttPort: 6004,
      frontendPort: 1,
      ttsPort: 2,
    })
    assert.deepEqual(readSavedPorts(file), { backendPort: 6001, pistonPort: 6003, sttPort: 6004 })
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(file, 'utf8'))).sort(), [
      'backendPort',
      'pistonPort',
      'sttPort',
    ])
  })

  it('treats a missing, corrupt or wrongly typed file as nothing saved', () => {
    const file = path.join(dir, 'ports.json')
    assert.deepEqual(readSavedPorts(file), {})
    writeFileSync(file, '{not json')
    assert.deepEqual(readSavedPorts(file), {})
    writeFileSync(file, JSON.stringify({ backendPort: '6001', sttPort: 6004 }))
    assert.deepEqual(readSavedPorts(file), { sttPort: 6004 })
  })

  it('lets saved values override the defaults', () => {
    const defaults = { backendPort: 5001, sttPort: 5004 }
    assert.deepEqual(effectivePorts(defaults, { backendPort: 6001 }), {
      backendPort: 6001,
      sttPort: 5004,
    })
  })
})

describe('validatePorts', () => {
  const ok = { backendPort: 5001, pistonPort: 5003, sttPort: 5004 }

  it('accepts distinct ports in range', () => {
    assert.deepEqual(validatePorts(ok), {})
  })

  it('rejects non-integers and out-of-range values', () => {
    const errors = validatePorts({ backendPort: 80, pistonPort: NaN, sttPort: 70000 })
    assert.match(errors.backendPort, /between 1024 and 65535/)
    assert.match(errors.pistonPort, /whole number/)
    assert.match(errors.sttPort, /between 1024 and 65535/)
  })

  it('rejects two services on one port and names the other one', () => {
    const errors = validatePorts({ ...ok, sttPort: 5001 })
    assert.equal(errors.backendPort, undefined)
    assert.match(errors.sttPort, /same as the App port/)
  })
})

describe('withHiddenPorts', () => {
  const defaults = {
    backendPort: 5001,
    frontendPort: 5002,
    pistonPort: 5003,
    sttPort: 5004,
    ttsPort: 5005,
  }

  it('keeps the defaults when they do not clash', () => {
    const all = withHiddenPorts({ backendPort: 6001, pistonPort: 6003, sttPort: 6004 }, defaults)
    assert.equal(all.frontendPort, 5002)
    assert.equal(all.ttsPort, 5005)
  })

  it('moves a hidden port that a visible one now uses, so the backend config stays valid', () => {
    const all = withHiddenPorts({ backendPort: 5002, pistonPort: 5005, sttPort: 5006 }, defaults)
    const values = Object.values(all)
    assert.equal(new Set(values).size, values.length)
    assert.equal(all.backendPort, 5002)
    assert.equal(all.frontendPort, 5003)
    assert.equal(all.ttsPort, 5007)
  })
})

describe('portEnv', () => {
  it('maps every port to its IP_* variable as a string', () => {
    const env = portEnv({ backendPort: 1, frontendPort: 2, pistonPort: 3, sttPort: 4, ttsPort: 5 })
    assert.deepEqual(env, {
      IP_BACKEND_PORT: '1',
      IP_PISTON_PORT: '3',
      IP_STT_PORT: '4',
      IP_FRONTEND_PORT: '2',
      IP_TTS_PORT: '5',
    })
  })
})

describe('isPortListening', () => {
  it('is true while a server listens and false once it closes', async () => {
    const server = net.createServer()
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address()
    assert.equal(await isPortListening(port, '127.0.0.1'), true)
    await new Promise((resolve) => server.close(resolve))
    assert.equal(await isPortListening(port, '127.0.0.1'), false)
  })
})
