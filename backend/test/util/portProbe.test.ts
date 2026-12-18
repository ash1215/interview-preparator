import net from 'node:net'
import { describe, expect, it } from 'vitest'
import { isPortListening } from '../../src/util/portProbe'

function listen(host?: string): Promise<{ port: number; close: () => Promise<void> }> {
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

describe('isPortListening', () => {
  it('sees a listener on a specific address and on the wildcard address', async () => {
    for (const host of ['127.0.0.1', undefined]) {
      const held = await listen(host)
      try {
        expect(await isPortListening(held.port, '127.0.0.1'), String(host)).toBe(true)
      } finally {
        await held.close()
      }
    }
  })

  it('treats a port nobody listens on as free', async () => {
    const held = await listen('127.0.0.1')
    const { port } = held
    await held.close()
    expect(await isPortListening(port, '127.0.0.1')).toBe(false)
  })
})
