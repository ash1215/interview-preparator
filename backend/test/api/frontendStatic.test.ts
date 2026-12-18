import http from 'node:http'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadConfig } from '../../config/default'
import { startTestBackend, type TestBackend } from '../support/testBackend'

let dist: string
let t: TestBackend

beforeEach(async () => {
  dist = mkdtempSync(path.join(tmpdir(), 'ip-dist-'))
  mkdirSync(path.join(dist, 'assets'))
  writeFileSync(path.join(dist, 'index.html'), '<!doctype html><div id="root"></div>')
  writeFileSync(path.join(dist, 'assets', 'app.js'), 'console.log(1)')
  writeFileSync(path.join(dist, '.secret'), 'nope')
  t = await startTestBackend({ frontendDist: dist })
})
afterEach(async () => {
  await t.close()
  rmSync(dist, { recursive: true, force: true })
})

describe('serving the built frontend (IP_FRONTEND_DIST)', () => {
  it('serves index.html at the root', async () => {
    const res = await fetch(`${t.url}/`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/html')
    expect(await res.text()).toContain('id="root"')
  })

  it('serves built assets with their own content type', async () => {
    const res = await fetch(`${t.url}/assets/app.js`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('javascript')
  })

  it('falls back to index.html for client-side routes, so reload and deep links work', async () => {
    const res = await fetch(`${t.url}/interviews/abc123`)
    expect(res.status).toBe(200)
    expect(await res.text()).toContain('id="root"')
  })

  it('never answers /api paths with the page: an unknown API route stays a JSON 404', async () => {
    const res = await fetch(`${t.url}/api/v1/does-not-exist`)
    expect(res.status).toBe(404)
    expect(res.headers.get('content-type')).toContain('application/json')
  })

  it('still refuses a foreign Host header', async () => {
    const status = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port: t.port, path: '/', headers: { host: 'evil.example' } },
        (res) => {
          res.resume()
          resolve(res.statusCode ?? 0)
        },
      )
      req.on('error', reject)
      req.end()
    })
    expect(status).toBe(403)
  })

  it('does not serve dotfiles or climb out of the folder', async () => {
    // A dotfile is not served as itself: the request falls through to the page.
    expect(await (await fetch(`${t.url}/.secret`)).text()).not.toContain('nope')
    const traversal = await fetch(`${t.url}/..%2f..%2fetc%2fpasswd`)
    expect(await traversal.text()).not.toContain('root:')
  })
})

describe('config', () => {
  it('is off unless IP_FRONTEND_DIST is set', () => {
    expect(loadConfig({ env: {}, envFile: false }).frontendDist).toBeUndefined()
  })

  it('resolves IP_FRONTEND_DIST to an absolute path', () => {
    const cfg = loadConfig({ env: { IP_FRONTEND_DIST: '/tmp/some/dist' }, envFile: false })
    expect(cfg.frontendDist).toBe('/tmp/some/dist')
  })
})
