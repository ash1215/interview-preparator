import { beforeEach, describe, expect, it } from 'vitest'
import type { WsServerMessage } from '@ip/shared'
import { FakeSocketFactory, ManualRecovery, ManualTimers } from '../test/fakes'
import { ManagedSocket, type SocketStatus } from './interviewSocket'

let sockets: FakeSocketFactory
let timers: ManualTimers
let recovery: ManualRecovery
let messages: WsServerMessage[]
let binary: ArrayBuffer[]
let statuses: SocketStatus[]
let urls: string[]
let socket: ManagedSocket

function make(options: { random?: () => number } = {}): ManagedSocket {
  return new ManagedSocket({
    url: () => {
      const url = `ws://test/ws?n=${urls.length}`
      urls.push(url)
      return url
    },
    onMessage: (m) => messages.push(m),
    onBinary: (b) => binary.push(b),
    onStatus: (s) => statuses.push(s),
    createSocket: sockets.create,
    timers,
    recovery,
    random: options.random ?? (() => 1), // delay = the full ceiling, so the numbers are exact
  })
}

beforeEach(() => {
  sockets = new FakeSocketFactory()
  timers = new ManualTimers()
  recovery = new ManualRecovery()
  messages = []
  binary = []
  statuses = []
  urls = []
  socket = make()
})

const hello: WsServerMessage = {
  type: 'phase.tick',
  phase: 'clarify',
  elapsedMs: 1,
  remainingMs: 2,
}

describe('connecting', () => {
  it('opens one socket, asks for the url at that moment, and reports the status', () => {
    expect(socket.status).toBe('idle')
    socket.connect()
    expect(sockets.sockets).toHaveLength(1)
    expect(sockets.last.url).toBe('ws://test/ws?n=0')
    expect(sockets.last.binaryType).toBe('arraybuffer')
    sockets.last.open()
    expect(statuses).toEqual(['connecting', 'open'])
  })

  it('ignores a second connect()', () => {
    socket.connect()
    socket.connect()
    expect(sockets.sockets).toHaveLength(1)
    expect(recovery.subscribers).toBe(1)
  })

  it('delivers parsed JSON messages and binary frames', () => {
    socket.connect()
    sockets.last.open()
    sockets.last.receive(hello)
    const frame = new ArrayBuffer(4)
    sockets.last.receiveRaw(frame)
    expect(messages).toEqual([hello])
    expect(binary).toEqual([frame])
  })

  it('drops malformed frames instead of throwing', () => {
    socket.connect()
    sockets.last.open()
    sockets.last.receiveRaw('not json')
    sockets.last.receiveRaw('[1,2]')
    sockets.last.receiveRaw('{"no":"type"}')
    sockets.last.receiveRaw('{"type":7}')
    expect(messages).toEqual([])
  })

  it('treats a throwing socket constructor as a failed attempt and retries', () => {
    let calls = 0
    const flaky = new ManagedSocket({
      url: () => 'ws://x',
      onMessage: () => undefined,
      createSocket: (url) => {
        calls += 1
        if (calls === 1) throw new Error('blocked')
        return sockets.create(url)
      },
      timers,
      recovery,
      random: () => 1,
    })
    flaky.connect()
    expect(flaky.status).toBe('reconnecting')
    timers.fireNext()
    expect(sockets.sockets).toHaveLength(1)
  })
})

describe('sending', () => {
  it('sends JSON only while open, and says whether it did', () => {
    expect(socket.send({ type: 'chat.stop' })).toBe(false)
    socket.connect()
    expect(socket.send({ type: 'chat.stop' })).toBe(false) // still connecting
    sockets.last.open()
    expect(socket.send({ type: 'chat.stop' })).toBe(true)
    expect(sockets.last.sent).toEqual(['{"type":"chat.stop"}'])
  })
})

describe('reconnecting', () => {
  it('backs off exponentially up to the cap, using the url for the new attempt', () => {
    socket.connect()
    const delays: number[] = []
    for (let i = 0; i < 7; i++) {
      sockets.last.drop()
      delays.push(timers.delays[0] ?? -1)
      timers.fireNext()
    }
    expect(delays).toEqual([500, 1000, 2000, 4000, 8000, 10000, 10000])
    expect(urls.at(-1)).toBe('ws://test/ws?n=7')
    expect(socket.status).toBe('reconnecting')
  })

  it('adds jitter between half the delay and the full delay', () => {
    expect(make({ random: () => 0 }).delayFor(2)).toBe(1000)
    expect(make({ random: () => 0.5 }).delayFor(2)).toBe(1500)
    expect(make({ random: () => 1 }).delayFor(2)).toBe(2000)
  })

  it('starts the backoff over once the server has sent something', () => {
    socket.connect()
    sockets.last.drop()
    timers.fireNext()
    sockets.last.drop()
    expect(timers.delays).toEqual([1000])
    timers.fireNext()
    sockets.last.open()
    sockets.last.receive(hello)
    sockets.last.drop()
    expect(timers.delays).toEqual([500])
  })

  it('does not reset the backoff just because the socket opened (a server that accepts then drops)', () => {
    socket.connect()
    sockets.last.drop()
    timers.fireNext()
    sockets.last.open()
    sockets.last.drop()
    expect(timers.delays).toEqual([1000])
  })

  it('goes back to open after a reconnect', () => {
    socket.connect()
    sockets.last.open()
    sockets.last.drop()
    expect(socket.status).toBe('reconnecting')
    timers.fireNext()
    sockets.last.open()
    expect(statuses).toEqual(['connecting', 'open', 'reconnecting', 'open'])
  })
})

describe('the generation guard', () => {
  it('ignores everything from a socket that has been replaced', () => {
    socket.connect()
    const old = sockets.last
    old.drop()
    timers.fireNext()
    const fresh = sockets.last
    fresh.open()
    // The old socket's late events must not touch the new connection.
    old.receive(hello)
    old.drop()
    expect(messages).toEqual([])
    expect(socket.status).toBe('open')
    expect(timers.pending).toBe(0)
    expect(fresh.closedByClient).toBe(false)
  })

  it('does not schedule a second retry when a stale close arrives', () => {
    socket.connect()
    const old = sockets.last
    old.drop()
    expect(timers.pending).toBe(1)
    timers.fireNext()
    old.drop()
    expect(timers.pending).toBe(0)
  })
})

describe('recovery', () => {
  it('reconnects at once, without waiting out the backoff, when the tab becomes visible', () => {
    socket.connect()
    sockets.last.drop()
    sockets.last.drop() // a duplicate event changes nothing
    expect(timers.pending).toBe(1)
    recovery.fire()
    expect(timers.pending).toBe(0)
    expect(sockets.sockets).toHaveLength(2)
    expect(socket.status).toBe('reconnecting')
  })

  it('restarts the backoff from the beginning after a recovery', () => {
    socket.connect()
    for (let i = 0; i < 3; i++) {
      sockets.last.drop()
      timers.fireNext()
    }
    sockets.last.drop()
    recovery.fire()
    sockets.last.drop()
    expect(timers.delays).toEqual([500])
  })

  it('leaves a healthy or connecting socket alone', () => {
    socket.connect()
    recovery.fire()
    expect(sockets.sockets).toHaveLength(1)
    sockets.last.open()
    recovery.fire()
    expect(sockets.sockets).toHaveLength(1)
  })

  it('does nothing before connect() or after close()', () => {
    recovery.fire()
    expect(sockets.sockets).toHaveLength(0)
    socket.connect()
    socket.close()
    recovery.fire()
    expect(sockets.sockets).toHaveLength(1)
  })
})

describe('refusal and shutdown', () => {
  it('gives up when the server closes with 1008 (interview not found)', () => {
    socket.connect()
    sockets.last.open()
    sockets.last.drop(1008)
    expect(socket.status).toBe('refused')
    expect(timers.pending).toBe(0)
    expect(recovery.subscribers).toBe(0)
  })

  it('close() stops everything: timer, subscriptions, callbacks, the socket', () => {
    socket.connect()
    const first = sockets.last
    first.drop()
    expect(timers.pending).toBe(1)
    socket.close()
    expect(timers.pending).toBe(0)
    expect(recovery.subscribers).toBe(0)
    expect(socket.status).toBe('closed')

    const second = new ManagedSocket({
      url: () => 'ws://x',
      onMessage: (m) => messages.push(m),
      createSocket: sockets.create,
      timers,
      recovery,
    })
    second.connect()
    const live = sockets.last
    live.open()
    second.close()
    expect(live.closedByClient).toBe(true)
    live.receive(hello) // a late frame after close
    expect(messages).toEqual([])
    expect(second.send({ type: 'chat.stop' })).toBe(false)
  })

  it('close() is safe to repeat', () => {
    socket.connect()
    socket.close()
    socket.close()
    expect(statuses.filter((s) => s === 'closed')).toHaveLength(1)
  })
})
