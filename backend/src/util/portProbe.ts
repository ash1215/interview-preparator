// Is something already listening on this port? `server.listen` alone cannot say. On macOS a bind to
// a specific address (127.0.0.1) succeeds next to another process that holds the wildcard address
// (`*:3001`, which is how `claude-workbench` listens), so there is no EADDRINUSE and the new server
// would quietly shadow the old one for local clients. Connecting is the check that cannot be fooled.
import net from 'node:net'

/**
 * `true` when a connection to `host:port` is accepted, so something is listening there.
 * Refused, unreachable, or silent past `timeoutMs` all mean the port is free.
 */
export function isPortListening(port: number, host: string, timeoutMs = 750): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host })
    const finish = (listening: boolean): void => {
      socket.destroy()
      resolve(listening)
    }
    socket.setTimeout(timeoutMs, () => finish(false))
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
  })
}
