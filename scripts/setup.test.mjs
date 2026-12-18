// Unit tests for the pure parts of scripts/setup.mjs. Run with `npm run test:scripts`.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import path from 'node:path'
import {
  envAction,
  expandHome,
  nodeVersionOk,
  parseClaudeAuth,
  parseCursorAuth,
  portProblems,
  readEnvValue,
  setEnvValue,
} from './setup.mjs'

describe('nodeVersionOk', () => {
  it('accepts the minimum major and anything newer', () => {
    assert.equal(nodeVersionOk('22.0.0'), true)
    assert.equal(nodeVersionOk('v26.5.0'), true)
  })
  it('rejects older majors and unreadable versions', () => {
    assert.equal(nodeVersionOk('20.11.1'), false)
    assert.equal(nodeVersionOk('garbage'), false)
    assert.equal(nodeVersionOk(''), false)
  })
})

describe('envAction', () => {
  it('keeps an existing .env, creates one from the example, or reports a missing example', () => {
    assert.equal(envAction({ envExists: true, exampleExists: true }), 'keep')
    assert.equal(envAction({ envExists: false, exampleExists: true }), 'create')
    assert.equal(envAction({ envExists: false, exampleExists: false }), 'missing-example')
  })
})

describe('readEnvValue and expandHome', () => {
  it('reads a plain KEY=value and ignores comments and other keys', () => {
    const text = '# IP_DATA_DIR=/nope\nIP_PORT=1\nIP_DATA_DIR=  ~/data  \n'
    assert.equal(readEnvValue(text, 'IP_DATA_DIR'), '~/data')
    assert.equal(readEnvValue(text, 'MISSING'), undefined)
  })
  it('strips quotes and expands ~ against the given home', () => {
    assert.equal(readEnvValue('IP_DATA_DIR="/tmp/x"', 'IP_DATA_DIR'), '/tmp/x')
    assert.equal(expandHome('~/d', '/home/me'), path.join('/home/me', 'd'))
    assert.equal(expandHome('/abs', '/home/me'), '/abs')
  })
})

describe('CLI sign-in output', () => {
  it('reads Claude loggedIn and Cursor isAuthenticated, and says null for anything else', () => {
    assert.equal(parseClaudeAuth('{"loggedIn": true}'), true)
    assert.equal(parseClaudeAuth('{"loggedIn": false}'), false)
    assert.equal(parseCursorAuth('{"isAuthenticated": true}'), true)
    assert.equal(parseCursorAuth('Not logged in'), null)
    assert.equal(parseClaudeAuth('[]'), null)
  })
})

describe('readEnvValue with inline comments', () => {
  it('drops a trailing comment but keeps a # inside quotes', () => {
    assert.equal(readEnvValue('IP_BACKEND_PORT=5001    # Express\n', 'IP_BACKEND_PORT'), '5001')
    assert.equal(readEnvValue('IP_STT_PROMPT="a # b"\n', 'IP_STT_PROMPT'), 'a # b')
    assert.equal(readEnvValue('IP_X=   # nothing\n', 'IP_X'), undefined)
  })
})

describe('setEnvValue', () => {
  const text = 'IP_BACKEND_PORT=5001    # Express\n# IP_STT_PORT=1\nIP_STT_PORT=5004\n'

  it('changes the value in place and keeps the trailing comment', () => {
    const out = setEnvValue(text, 'IP_BACKEND_PORT', 6001)
    assert.match(out, /^IP_BACKEND_PORT=6001 {4}# Express$/m)
  })

  it('leaves commented-out lines alone and edits the live one', () => {
    const out = setEnvValue(text, 'IP_STT_PORT', 6004)
    assert.match(out, /^# IP_STT_PORT=1$/m)
    assert.match(out, /^IP_STT_PORT=6004$/m)
  })

  it('appends a missing key on its own line', () => {
    assert.equal(setEnvValue('A=1', 'B', 2), 'A=1\nB=2\n')
    assert.equal(setEnvValue('', 'B', 2), 'B=2\n')
  })

  it('does not match a longer key that merely starts with the name', () => {
    const out = setEnvValue('IP_STT_PORT_EXTRA=9\n', 'IP_STT_PORT', 6004)
    assert.match(out, /^IP_STT_PORT_EXTRA=9$/m)
    assert.match(out, /^IP_STT_PORT=6004$/m)
  })
})

describe('portProblems', () => {
  const ok = {
    IP_BACKEND_PORT: 5001,
    IP_FRONTEND_PORT: 5002,
    IP_PISTON_PORT: 5003,
    IP_STT_PORT: 5004,
    IP_TTS_PORT: 5005,
  }

  it('accepts five distinct ports in range', () => {
    assert.deepEqual(portProblems(ok), [])
  })

  it('names a duplicate and an out-of-range port', () => {
    const problems = portProblems({ ...ok, IP_STT_PORT: 5001, IP_TTS_PORT: 80 })
    assert.equal(problems.length, 2)
    assert.match(problems[0], /IP_STT_PORT and IP_BACKEND_PORT are both 5001/)
    assert.match(problems[1], /IP_TTS_PORT must be a whole number from 1024/)
  })

  it('rejects text that is not a number', () => {
    assert.match(portProblems({ ...ok, IP_BACKEND_PORT: Number('abc') })[0], /IP_BACKEND_PORT/)
  })
})
