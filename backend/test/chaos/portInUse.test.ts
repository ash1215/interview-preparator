// DESIGN §11, "Port already in use": the real entry point exits non-zero and names the variable to
// change. It never falls back to another port, which would desync the Vite proxy and the origin list.
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const BACKEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

function occupyPort(host?: string): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, host, () => {
      const address = server.address()
      if (address === null || typeof address === 'string') return reject(new Error('no port'))
      resolve({
        port: address.port,
        close: () => new Promise<void>((done) => server.close(() => done())),
      })
    })
  })
}

function runServer(env: Record<string, string>): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
      cwd: BACKEND_DIR,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()))
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()))
    // A server that wrongly started would never exit by itself, so the test must not wait for it.
    const guard = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error(`the server did not exit. Output so far:\n${output}`))
    }, 20_000)
    child.once('error', reject)
    child.once('exit', (code) => {
      clearTimeout(guard)
      resolve({ code, output })
    })
  })
}

describe('backend port already in use', () => {
  // The wildcard case is how claude-workbench holds its port (`*:3001`). On macOS a bind to
  // 127.0.0.1 next to it raises no EADDRINUSE, so the server must notice by asking the port.
  const holders: Array<[string, string | undefined]> = [
    ['a specific address', '127.0.0.1'],
    ['the wildcard address, as claude-workbench does', undefined],
  ]
  it.each(holders)(
    'exits non-zero and names the variable to change when another process holds %s',
    async (_label, host) => {
      const taken = await occupyPort(host)
      const dataDir = mkdtempSync(path.join(os.tmpdir(), 'ip-port-in-use-'))
      try {
        const result = await runServer({
          IP_BACKEND_PORT: String(taken.port),
          IP_DATA_DIR: dataDir,
          IP_BIND_HOST: '127.0.0.1',
          LOG_LEVEL: 'info',
        })
        expect(result.code).toBe(1)
        expect(result.output).toContain(`Port ${taken.port} is already in use`)
        expect(result.output).toContain('IP_BACKEND_PORT')
        expect(result.output).not.toContain('backend listening')
      } finally {
        await taken.close()
        rmSync(dataDir, { recursive: true, force: true })
      }
    },
    30_000,
  )
})
