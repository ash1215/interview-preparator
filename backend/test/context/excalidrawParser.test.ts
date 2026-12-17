import { describe, expect, it } from 'vitest'
import {
  ENDPOINT_PROXIMITY_PX,
  MAX_DIFF_BULLETS,
  diffTopologies,
  parseExcalidraw,
  renderTopology,
} from '../../src/context/excalidrawParser'

type El = Record<string, unknown>

const rect = (id: string, x: number, y: number, w = 100, h = 60, extra: El = {}): El => ({
  id,
  type: 'rectangle',
  x,
  y,
  width: w,
  height: h,
  isDeleted: false,
  ...extra,
})

const text = (id: string, content: string, x: number, y: number, extra: El = {}): El => ({
  id,
  type: 'text',
  text: content,
  x,
  y,
  width: Math.max(10, content.length * 8),
  height: 20,
  isDeleted: false,
  ...extra,
})

/** An arrow from (x1, y1) to (x2, y2), with an arrowhead at the end unless told otherwise. */
const arrow = (
  id: string,
  [x1, y1]: [number, number],
  [x2, y2]: [number, number],
  extra: El = {},
): El => ({
  id,
  type: 'arrow',
  x: x1,
  y: y1,
  width: x2 - x1,
  height: y2 - y1,
  points: [
    [0, 0],
    [x2 - x1, y2 - y1],
  ],
  startArrowhead: null,
  endArrowhead: 'arrow',
  startBinding: null,
  endBinding: null,
  isDeleted: false,
  ...extra,
})

const bind = (elementId: string) => ({ elementId, focus: 0, gap: 4 })

describe('labels', () => {
  it('uses a text bound to the box', () => {
    const t = parseExcalidraw([rect('a', 0, 0), text('t', 'API', 500, 500, { containerId: 'a' })])
    expect(t.nodes).toEqual([{ id: 'a', shortId: 'n1', kind: 'box', label: 'API' }])
  })

  it('uses a text that only sits inside the box', () => {
    const t = parseExcalidraw([rect('a', 0, 0), text('t', 'Cache', 20, 20)])
    expect(t.nodes[0]?.label).toBe('Cache')
    expect(t.freeNotes).toEqual([])
  })

  it('gives an inside text to the smallest box around it', () => {
    const t = parseExcalidraw([
      rect('outer', 0, 0, 400, 300, { strokeStyle: 'solid' }),
      rect('inner', 100, 100, 100, 60),
      text('t', 'Redis', 120, 120),
    ])
    const inner = t.nodes.find((n) => n.id === 'inner')
    expect(inner?.label).toBe('Redis')
  })

  it('joins two texts inside one box', () => {
    const t = parseExcalidraw([
      rect('a', 0, 0),
      text('t1', 'Redis', 10, 5),
      text('t2', 'cluster', 10, 30),
    ])
    expect(t.nodes[0]?.label).toBe('Redis cluster')
  })

  it('keeps a long text inside a box as a note, not as its label', () => {
    const long = 'x'.repeat(90)
    const t = parseExcalidraw([rect('a', 0, 0, 800, 600), text('t', long, 20, 20)])
    expect(t.nodes[0]?.label).toBe('')
    expect(t.freeNotes).toHaveLength(1)
  })

  it('treats a text outside every box as a free note', () => {
    const t = parseExcalidraw([rect('a', 0, 0), text('t', '100k writes/s', 500, 500)])
    expect(t.freeNotes).toEqual(['100k writes/s'])
  })

  it('flattens newlines and shortens a very long note', () => {
    const t = parseExcalidraw([text('t', `line one\nline two ${'y'.repeat(400)}`, 0, 0)])
    expect(t.freeNotes[0]?.startsWith('line one line two')).toBe(true)
    expect(t.freeNotes[0]?.length).toBeLessThanOrEqual(200)
  })
})

describe('edges', () => {
  const two = [
    rect('a', 0, 0, 100, 60, { customData: { ipKind: 'client' } }),
    rect('b', 300, 0, 100, 60),
    text('ta', 'Client', 0, 0, { containerId: 'a' }),
    text('tb', 'API', 0, 0, { containerId: 'b' }),
  ]

  it('follows bindings', () => {
    const t = parseExcalidraw([
      ...two,
      arrow('e', [900, 900], [950, 950], { startBinding: bind('a'), endBinding: bind('b') }),
    ])
    expect(t.edges).toEqual([{ fromId: 'a', toId: 'b', bidirectional: false, directed: true }])
    expect(t.nodes[0]?.kind).toBe('client')
  })

  it('snaps an unbound end to a box within the proximity limit', () => {
    const t = parseExcalidraw([...two, arrow('e', [100 + 10, 30], [300 - 20, 30])])
    expect(t.edges).toHaveLength(1)
    expect(t.edges[0]).toMatchObject({ fromId: 'a', toId: 'b' })
  })

  it('does not snap beyond the limit and reports the loose arrow', () => {
    const gap = ENDPOINT_PROXIMITY_PX + 10
    const t = parseExcalidraw([...two, arrow('e', [100 + gap, 30], [300 - gap, 30])])
    expect(t.edges).toEqual([])
    expect(t.freeNotes[0]).toContain('neither end touches a component')
  })

  it('names the component when only one end is connected', () => {
    const t = parseExcalidraw([...two, arrow('e', [100, 30], [200, 30])])
    expect(t.edges).toEqual([])
    expect(t.freeNotes[0]).toContain('one end is at [n1] "Client"')
  })

  it('reads direction from the arrowheads', () => {
    const reversed = parseExcalidraw([
      ...two,
      arrow('e', [100, 30], [300, 30], { startArrowhead: 'arrow', endArrowhead: null }),
    ])
    expect(reversed.edges[0]).toMatchObject({ fromId: 'b', toId: 'a', directed: true })

    const both = parseExcalidraw([
      ...two,
      arrow('e', [100, 30], [300, 30], { startArrowhead: 'arrow', endArrowhead: 'arrow' }),
    ])
    expect(both.edges[0]).toMatchObject({ bidirectional: true, directed: true })

    const none = parseExcalidraw([...two, arrow('e', [100, 30], [300, 30], { endArrowhead: null })])
    expect(none.edges[0]).toMatchObject({ directed: false, bidirectional: false })

    const line = parseExcalidraw([...two, { ...arrow('e', [100, 30], [300, 30]), type: 'line' }])
    expect(line.edges[0]).toMatchObject({ directed: false })
  })

  it('uses a bound text as the arrow label', () => {
    const t = parseExcalidraw([
      ...two,
      arrow('e', [100, 30], [300, 30], { startBinding: bind('a'), endBinding: bind('b') }),
      text('l', 'HTTPS', 0, 0, { containerId: 'e' }),
    ])
    expect(t.edges[0]?.label).toBe('HTTPS')
    expect(t.freeNotes).toEqual([])
  })

  it('uses a loose text near the middle of the arrow as its label', () => {
    const t = parseExcalidraw([...two, arrow('e', [100, 30], [300, 30]), text('l', 'gRPC', 180, 5)])
    expect(t.edges[0]?.label).toBe('gRPC')
    expect(t.freeNotes).toEqual([])
  })

  it('leaves a text far from the arrow as a note', () => {
    const t = parseExcalidraw([
      ...two,
      arrow('e', [100, 30], [300, 30]),
      text('l', 'gRPC', 180, 200),
    ])
    expect(t.edges[0]?.label).toBeUndefined()
    expect(t.freeNotes).toEqual(['gRPC'])
  })

  it('finds the middle of a bent arrow along its path', () => {
    const bent: El = {
      ...arrow('e', [100, 30], [300, 30]),
      points: [
        [0, 0],
        [100, 0],
        [100, 100],
        [200, 100],
      ],
      height: 100,
    }
    const t = parseExcalidraw([
      rect('a', 0, 0, 100, 60),
      rect('b', 300, 70, 100, 60),
      bent,
      text('l', 'bent', 190, 70),
    ])
    expect(t.edges[0]?.label).toBe('bent')
  })

  it('does not repeat an identical connection', () => {
    const t = parseExcalidraw([
      ...two,
      arrow('e1', [100, 30], [300, 30]),
      arrow('e2', [100, 32], [300, 32]),
    ])
    expect(t.edges).toHaveLength(1)
  })

  it('keeps a connection from a component to itself', () => {
    const t = parseExcalidraw([
      ...two,
      arrow('e', [50, 0], [50, 0], { startBinding: bind('a'), endBinding: bind('a') }),
    ])
    expect(t.edges).toEqual([{ fromId: 'a', toId: 'a', bidirectional: false, directed: true }])
  })
})

describe('deleted and odd elements', () => {
  it('ignores deleted elements', () => {
    const t = parseExcalidraw([
      rect('a', 0, 0),
      rect('gone', 300, 0, 100, 60, { isDeleted: true }),
      text('t', 'gone', 500, 500, { isDeleted: true }),
      arrow('e', [100, 30], [300, 30], { isDeleted: true }),
    ])
    expect(t.nodes.map((n) => n.id)).toEqual(['a'])
    expect(t.edges).toEqual([])
    expect(t.freeNotes).toEqual([])
  })

  it('survives junk without throwing', () => {
    const junk = [
      null,
      42,
      'x',
      {},
      { id: 1, type: 'rectangle' },
      { id: 'r', type: 'rectangle', x: 'a', width: Number.NaN },
      { id: 'ar', type: 'arrow', points: 'nope' },
      { id: 'tx', type: 'text', text: 5 },
      { id: 't2', type: 'text', text: 'ok', containerId: 'missing', x: 1, y: 1 },
    ] as unknown as El[]
    expect(() => parseExcalidraw(junk)).not.toThrow()
  })

  it('returns an empty topology for no scene', () => {
    expect(parseExcalidraw(null).nodes).toEqual([])
    expect(parseExcalidraw([]).edges).toEqual([])
    expect(renderTopology(parseExcalidraw([]))).toBe('')
  })

  it('numbers components in scene order and ignores freehand drawing', () => {
    const t = parseExcalidraw([
      rect('b', 0, 0),
      { id: 'f', type: 'freedraw', x: 0, y: 0, width: 5, height: 5 },
      rect('a', 300, 0),
    ])
    expect(t.nodes.map((n) => [n.id, n.shortId])).toEqual([
      ['b', 'n1'],
      ['a', 'n2'],
    ])
  })
})

describe('groups', () => {
  it('uses frameId and the frame name', () => {
    const t = parseExcalidraw([
      {
        id: 'f',
        type: 'frame',
        name: 'Edge',
        x: 0,
        y: 0,
        width: 600,
        height: 300,
        isDeleted: false,
      },
      rect('a', 10, 10, 100, 60, { frameId: 'f' }),
      rect('b', 700, 10),
    ])
    expect(t.nodes.find((n) => n.id === 'a')?.parentFrame).toBe('Edge')
    expect(t.nodes.find((n) => n.id === 'b')?.parentFrame).toBeUndefined()
  })

  it('finds a frame by position when frameId is missing', () => {
    const t = parseExcalidraw([
      { id: 'f', type: 'frame', x: 0, y: 0, width: 600, height: 300, isDeleted: false },
      rect('a', 10, 10),
    ])
    expect(t.nodes[0]?.parentFrame).toBe('Frame 1')
  })

  it('treats a dashed outline around components as a group, not a component', () => {
    const t = parseExcalidraw([
      rect('vpc', 0, 0, 600, 300, { strokeStyle: 'dashed' }),
      text('vl', 'VPC', 5, 5),
      rect('a', 50, 100),
      rect('b', 300, 100),
    ])
    expect(t.nodes.map((n) => n.id)).toEqual(['a', 'b'])
    expect(t.nodes.every((n) => n.parentFrame === 'VPC')).toBe(true)
    expect(t.freeNotes).toEqual([])
  })

  it('treats a solid box around several boxes as a group but not around one', () => {
    const many = parseExcalidraw([
      rect('o', 0, 0, 600, 300),
      rect('a', 50, 100),
      rect('b', 300, 100),
    ])
    expect(many.nodes.map((n) => n.id)).toEqual(['a', 'b'])
    const one = parseExcalidraw([rect('o', 0, 0, 600, 300), rect('a', 50, 100)])
    expect(one.nodes.map((n) => n.id)).toEqual(['o', 'a'])
  })

  it('does not draw an arrow to a group', () => {
    const t = parseExcalidraw([
      rect('vpc', 0, 0, 600, 300, { strokeStyle: 'dashed' }),
      rect('a', 50, 100),
      arrow('e', [100, 130], [100, 130], { startBinding: bind('a'), endBinding: bind('vpc') }),
    ])
    expect(t.edges).toEqual([{ fromId: 'a', toId: 'a', bidirectional: false, directed: true }])
  })
})

describe('renderTopology', () => {
  it('prints components, connections and notes', () => {
    const t = parseExcalidraw([
      rect('a', 0, 0, 100, 60, { customData: { ipKind: 'client' } }),
      text('ta', 'Mobile', 0, 0, { containerId: 'a' }),
      rect('b', 300, 0),
      text('tb', 'API', 0, 0, { containerId: 'b' }),
      rect('c', 600, 0),
      arrow('e', [100, 30], [300, 30], { startBinding: bind('a'), endBinding: bind('b') }),
      text('l', 'HTTPS', 180, 5),
      text('n', '50k rps', 400, 300),
      arrow('loose', [800, 800], [850, 800]),
    ])
    expect(renderTopology(t)).toBe(
      [
        'Components (3):',
        '  [n1] client: "Mobile"',
        '  [n2] box: "API"',
        '  [n3] box (no label)',
        'Connections (1):',
        '  [n1] "Mobile" --"HTTPS"--> [n2] "API"',
        'Other text and loose arrows on the board:',
        '  "50k rps"',
        '  "Unconnected arrow: neither end touches a component"',
      ].join('\n'),
    )
  })

  it('prints undirected and two-way connections', () => {
    const base = [rect('a', 0, 0), rect('b', 300, 0)]
    const line = renderTopology(
      parseExcalidraw([...base, arrow('e', [100, 30], [300, 30], { endArrowhead: null })]),
    )
    expect(line).toContain('[n1] box --- [n2] box')
    const both = renderTopology(
      parseExcalidraw([
        ...base,
        arrow('e', [100, 30], [300, 30], { startArrowhead: 'arrow', endArrowhead: 'arrow' }),
      ]),
    )
    expect(both).toContain('[n1] box <--> [n2] box')
  })
})

describe('diffTopologies', () => {
  const board = (extra: El[] = []) => [
    rect('a', 0, 0),
    text('ta', 'Order Service', 0, 0, { containerId: 'a' }),
    rect('b', 300, 0),
    text('tb', 'Order DB', 0, 0, { containerId: 'b' }),
    arrow('e1', [100, 30], [300, 30], { startBinding: bind('a'), endBinding: bind('b') }),
    ...extra,
  ]

  it('reports nothing when nothing changed', () => {
    expect(diffTopologies(parseExcalidraw(board()), parseExcalidraw(board()))).toEqual([])
  })

  it('reports added components, connections and notes', () => {
    const next = board([
      rect('c', 600, 0),
      text('tc', 'Redis Cache', 0, 0, { containerId: 'c' }),
      arrow('e2', [100, 30], [600, 30], {
        startBinding: bind('a'),
        endBinding: bind('c'),
      }),
      text('lab', 'cache-aside', 0, 0, { containerId: 'e2' }),
      text('n', 'TTL 5m', 700, 400),
    ])
    expect(diffTopologies(parseExcalidraw(board()), parseExcalidraw(next))).toEqual([
      '+ Added component: [n3] "Redis Cache"',
      '+ Connected: [n1] "Order Service" --"cache-aside"--> [n3] "Redis Cache"',
      '+ Added note: "TTL 5m"',
    ])
  })

  it('reports removals once: a removed component takes its connections with it', () => {
    const prev = parseExcalidraw(board())
    const next = parseExcalidraw([
      rect('a', 0, 0),
      text('ta', 'Order Service', 0, 0, { containerId: 'a' }),
    ])
    expect(diffTopologies(prev, next)).toEqual(['- Removed component: "Order DB"'])
  })

  it('reports a removed connection between components that remain', () => {
    const prev = parseExcalidraw(board())
    const next = parseExcalidraw(board().filter((e) => e['id'] !== 'e1'))
    expect(diffTopologies(prev, next)).toEqual([
      '- Removed connection: [n1] "Order Service" --> [n2] "Order DB"',
    ])
  })

  it('reports renames and changed connection labels', () => {
    const prev = parseExcalidraw(board())
    const next = parseExcalidraw(
      board()
        .map((e) => (e['id'] === 'tb' ? { ...e, text: 'Orders (Postgres)' } : e))
        .concat([text('lab', 'writes', 0, 0, { containerId: 'e1' })]),
    )
    expect(diffTopologies(prev, next)).toEqual([
      '~ Renamed component: [n2] "Order DB" -> "Orders (Postgres)"',
      '~ Connection changed: [n1] "Order Service" --"writes"--> [n2] "Orders (Postgres)"',
    ])
  })

  it('reports a component moving into or out of a group', () => {
    const frame = {
      id: 'f',
      type: 'frame',
      name: 'Backend',
      x: -10,
      y: -10,
      width: 140,
      height: 90,
      isDeleted: false,
    }
    const prev = parseExcalidraw(board())
    const next = parseExcalidraw([...board(), frame])
    expect(diffTopologies(prev, next)).toEqual([
      '~ Moved [n1] "Order Service" into group "Backend"',
    ])
    expect(diffTopologies(next, prev)).toEqual([
      '~ Moved [n1] "Order Service" out of group "Backend"',
    ])
  })

  it('treats an arrow pointing the other way as a different connection', () => {
    const prev = parseExcalidraw(board())
    const flipped = board().map((e) =>
      e['id'] === 'e1' ? { ...e, startBinding: bind('b'), endBinding: bind('a') } : e,
    )
    expect(diffTopologies(prev, parseExcalidraw(flipped))).toEqual([
      '+ Connected: [n2] "Order DB" --> [n1] "Order Service"',
      '- Removed connection: [n1] "Order Service" --> [n2] "Order DB"',
    ])
  })

  it('does not call a moved component new', () => {
    const moved = board().map((e) => (e['id'] === 'a' ? { ...e, x: 50, y: 50 } : e))
    expect(diffTopologies(parseExcalidraw(board()), parseExcalidraw(moved))).toEqual([])
  })

  it('caps a very long list', () => {
    const many = Array.from({ length: MAX_DIFF_BULLETS + 10 }, (_, i) => rect(`r${i}`, i * 200, 0))
    const out = diffTopologies(parseExcalidraw([]), parseExcalidraw(many))
    expect(out).toHaveLength(MAX_DIFF_BULLETS + 1)
    expect(out[out.length - 1]).toBe('… and 10 more changes')
  })
})
