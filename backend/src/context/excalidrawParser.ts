// Turns the candidate's Excalidraw scene into text the interviewer can read (DESIGN §7.2, PLAN P9.3).
//
// A scene is a flat list of rectangles, text and arrows. People draw quickly: an arrow may end ten
// pixels outside a box without being bound to it, and a label may sit inside a box without being
// bound as its text. The parser therefore reads both the explicit links (bindings, `containerId`,
// `frameId`) and the geometry, and the result is a small graph: components, connections between
// them, and free notes.
//
// Everything here is pure and works on untrusted data. An element is a plain record; every field is
// checked before use and nothing the candidate typed is interpreted, only copied (and shortened).

export interface TopologyNode {
  /** The element id in the scene. Stable across turns, so a diff can tell "moved" from "new". */
  id: string
  /** `n1`, `n2`, ... in scene order. What the interviewer and the candidate call it in chat. */
  shortId: string
  kind: string
  label: string
  /** The group (frame or dashed boundary) the component sits in. */
  parentFrame?: string
}

export interface TopologyEdge {
  fromId: string
  toId: string
  label?: string
  /** Arrowheads at both ends. */
  bidirectional: boolean
  /** `false` for a plain line, or an arrow with no head. */
  directed: boolean
}

export interface SemanticTopology {
  nodes: TopologyNode[]
  edges: TopologyEdge[]
  /** Text that is not part of a component, and arrows that do not connect two components. */
  freeNotes: string[]
}

export const EMPTY_TOPOLOGY: SemanticTopology = { nodes: [], edges: [], freeNotes: [] }

/** How far outside a box an arrow end may land and still count as touching it. */
export const ENDPOINT_PROXIMITY_PX = 28
/** How far from the middle of an arrow a loose text may sit and still be its label. */
export const ARROW_LABEL_PROXIMITY_PX = 24
/** A text this long (or longer) inside a box is a note, not the box's label. */
export const MAX_LABEL_CHARS = 80
/** An unbound text this long is not taken as an arrow label. */
const MAX_ARROW_LABEL_CHARS = 40

const MAX_NODES = 200
const MAX_EDGES = 400
const MAX_NOTES = 40
const MAX_NOTE_CHARS = 200

type Element = Record<string, unknown>

interface Box {
  x: number
  y: number
  w: number
  h: number
}

interface Shape {
  el: Element
  id: string
  type: string
  box: Box
  area: number
  /** Set for shapes that turned out to be a boundary rather than a component. */
  cluster: boolean
  label: string[]
  frameId: string | null
}

// ── Safe field access ────────────────────────────────────────────────────────

function str(el: Element, key: string): string | null {
  const value = el[key]
  return typeof value === 'string' ? value : null
}

function num(el: Element, key: string): number {
  const value = el[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

/** A box with positive size, normalised so a negative width or height still gives a valid box. */
function boxOf(el: Element): Box {
  const x = num(el, 'x')
  const y = num(el, 'y')
  const w = num(el, 'width')
  const h = num(el, 'height')
  return { x: Math.min(x, x + w), y: Math.min(y, y + h), w: Math.abs(w), h: Math.abs(h) }
}

const centerOf = (b: Box): [number, number] => [b.x + b.w / 2, b.y + b.h / 2]

function contains(outer: Box, x: number, y: number): boolean {
  return x > outer.x && x < outer.x + outer.w && y > outer.y && y < outer.y + outer.h
}

function containsBox(outer: Box, inner: Box): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.w <= outer.x + outer.w &&
    inner.y + inner.h <= outer.y + outer.h &&
    (inner.w < outer.w || inner.h < outer.h)
  )
}

/** Distance from a point to a box; 0 when the point is inside. */
function distanceToBox(box: Box, x: number, y: number): number {
  const dx = Math.max(box.x - x, 0, x - (box.x + box.w))
  const dy = Math.max(box.y - y, 0, y - (box.y + box.h))
  return Math.hypot(dx, dy)
}

/** One line, collapsed whitespace, at most `max` characters. */
function tidy(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`
}

// ── Arrow geometry ───────────────────────────────────────────────────────────

type Point = [number, number]

function worldPoints(el: Element): Point[] {
  const x = num(el, 'x')
  const y = num(el, 'y')
  const raw = el['points']
  const points: Point[] = []
  if (Array.isArray(raw)) {
    for (const p of raw) {
      if (
        Array.isArray(p) &&
        typeof p[0] === 'number' &&
        typeof p[1] === 'number' &&
        Number.isFinite(p[0]) &&
        Number.isFinite(p[1])
      ) {
        points.push([x + p[0], y + p[1]])
      }
    }
  }
  if (points.length >= 2) return points
  return [
    [x, y],
    [x + num(el, 'width'), y + num(el, 'height')],
  ]
}

/** The point halfway along the path. */
function midpointOf(points: readonly Point[]): Point {
  let total = 0
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1])
  }
  let remaining = total / 2
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!
    const b = points[i]!
    const seg = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (seg >= remaining && seg > 0) {
      const t = remaining / seg
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
    }
    remaining -= seg
  }
  return points[points.length - 1]!
}

// ── Parser ───────────────────────────────────────────────────────────────────

const CONTAINER_TYPES = new Set([
  'rectangle',
  'ellipse',
  'diamond',
  'image',
  'embeddable',
  'iframe',
])
const FRAME_TYPES = new Set(['frame', 'magicframe'])
const CONNECTOR_TYPES = new Set(['arrow', 'line'])

const KIND_BY_TYPE: Readonly<Record<string, string>> = {
  rectangle: 'box',
  ellipse: 'ellipse',
  diamond: 'diamond',
  image: 'image',
  embeddable: 'embed',
  iframe: 'embed',
}

/** `customData.kind` from the system-design library, when it is a short plain word. */
function libraryKind(el: Element): string | null {
  const data = el['customData']
  if (typeof data !== 'object' || data === null) return null
  const kind = (data as Record<string, unknown>)['ipKind']
  return typeof kind === 'string' && /^[a-z][a-z0-9_]{0,30}$/.test(kind) ? kind : null
}

function isBoundary(shape: Shape, shapes: readonly Shape[]): boolean {
  if (shape.type !== 'rectangle') return false
  const stroke = str(shape.el, 'strokeStyle')
  const inside = shapes.filter((o) => o !== shape && containsBox(shape.box, o.box)).length
  if (inside === 0) return false
  // A dashed or dotted outline around anything is a boundary; a solid one only around several.
  return stroke === 'dashed' || stroke === 'dotted' || inside >= 2
}

/** The smallest shape from `candidates` whose box holds the point, or `null`. */
function smallestAround(candidates: readonly Shape[], x: number, y: number): Shape | null {
  let best: Shape | null = null
  for (const shape of candidates) {
    if (!contains(shape.box, x, y)) continue
    if (!best || shape.area < best.area) best = shape
  }
  return best
}

function nearestWithin(candidates: readonly Shape[], [x, y]: Point, limit: number): Shape | null {
  let best: Shape | null = null
  let bestDistance = Infinity
  for (const shape of candidates) {
    const d = distanceToBox(shape.box, x, y)
    if (d > limit) continue
    if (d < bestDistance || (d === bestDistance && best !== null && shape.area < best.area)) {
      best = shape
      bestDistance = d
    }
  }
  return best
}

export function parseExcalidraw(elements: readonly Element[] | null | undefined): SemanticTopology {
  if (!elements || elements.length === 0) return EMPTY_TOPOLOGY
  const active = elements.filter(
    (el) => typeof el === 'object' && el !== null && el['isDeleted'] !== true,
  )

  const frames: Shape[] = []
  const connectors: Element[] = []
  const texts: Element[] = []
  const shapes: Shape[] = []
  for (const el of active) {
    const type = str(el, 'type')
    const id = str(el, 'id')
    if (!type || !id) continue
    if (type === 'text') texts.push(el)
    else if (CONNECTOR_TYPES.has(type)) connectors.push(el)
    else {
      const box = boxOf(el)
      const shape: Shape = {
        el,
        id,
        type,
        box,
        area: box.w * box.h,
        cluster: false,
        label: [],
        frameId: str(el, 'frameId'),
      }
      if (FRAME_TYPES.has(type)) frames.push(shape)
      else if (CONTAINER_TYPES.has(type)) shapes.push(shape)
    }
  }

  for (const shape of shapes) shape.cluster = isBoundary(shape, shapes)
  const nodes = shapes.filter((s) => !s.cluster)
  const clusters = shapes.filter((s) => s.cluster)
  const labelled = new Map<string, Shape>([...shapes, ...frames].map((s) => [s.id, s]))
  const connectorIds = new Set(connectors.map((c) => str(c, 'id')))

  // ── Labels ──
  const freeNotes: string[] = []
  const arrowLabel = new Map<string, string[]>()
  const loose: Element[] = []
  for (const text of texts) {
    const content = str(text, 'text') ?? ''
    const body = tidy(content, MAX_NOTE_CHARS)
    if (body === '') continue
    const containerId = str(text, 'containerId')
    if (containerId) {
      const owner = labelled.get(containerId)
      if (owner) {
        owner.label.push(tidy(content, MAX_LABEL_CHARS))
        continue
      }
      if (connectorIds.has(containerId)) {
        const list = arrowLabel.get(containerId) ?? []
        list.push(tidy(content, MAX_LABEL_CHARS))
        arrowLabel.set(containerId, list)
        continue
      }
    }
    loose.push(text)
  }

  const arrowGeometry = connectors.map((el) => {
    const points = worldPoints(el)
    return { el, id: str(el, 'id') ?? '', points, mid: midpointOf(points) }
  })

  for (const text of loose) {
    const content = str(text, 'text') ?? ''
    const box = boxOf(text)
    const [cx, cy] = centerOf(box)
    const short = content.length < MAX_LABEL_CHARS

    const inNode = smallestAround(nodes, cx, cy)
    if (inNode && short) {
      inNode.label.push(tidy(content, MAX_LABEL_CHARS))
      continue
    }
    if (!inNode && content.length < MAX_ARROW_LABEL_CHARS) {
      let near: (typeof arrowGeometry)[number] | null = null
      let nearDistance = ARROW_LABEL_PROXIMITY_PX
      for (const arrow of arrowGeometry) {
        const d = distanceToBox(box, arrow.mid[0], arrow.mid[1])
        if (d <= nearDistance) {
          near = arrow
          nearDistance = d
        }
      }
      if (near) {
        const list = arrowLabel.get(near.id) ?? []
        list.push(tidy(content, MAX_LABEL_CHARS))
        arrowLabel.set(near.id, list)
        continue
      }
    }
    if (!inNode && short) {
      const group = smallestAround([...clusters, ...frames], cx, cy)
      if (group && group.label.length === 0 && !FRAME_TYPES.has(group.type)) {
        group.label.push(tidy(content, MAX_LABEL_CHARS))
        continue
      }
    }
    freeNotes.push(tidy(content, MAX_NOTE_CHARS))
  }

  // ── Groups ──
  const groupName = (group: Shape, fallback: string): string => {
    const own = FRAME_TYPES.has(group.type) ? str(group.el, 'name') : null
    return tidy(own ?? group.label.join(' '), MAX_LABEL_CHARS) || fallback
  }
  const groupNames = new Map<string, string>()
  frames.forEach((f, i) => groupNames.set(f.id, groupName(f, `Frame ${i + 1}`)))
  clusters.forEach((c, i) => groupNames.set(c.id, groupName(c, `Group ${i + 1}`)))
  const groups = [...frames, ...clusters]

  const topologyNodes: TopologyNode[] = []
  const nodeById = new Map<string, TopologyNode>()
  for (const shape of nodes.slice(0, MAX_NODES)) {
    const node: TopologyNode = {
      id: shape.id,
      shortId: `n${topologyNodes.length + 1}`,
      kind: libraryKind(shape.el) ?? KIND_BY_TYPE[shape.type] ?? 'box',
      label: tidy(shape.label.join(' '), MAX_LABEL_CHARS),
    }
    const [cx, cy] = centerOf(shape.box)
    const explicit = shape.frameId ? groupNames.get(shape.frameId) : undefined
    const around = explicit ?? smallestGroupName(groups, groupNames, shape, cx, cy)
    if (around) node.parentFrame = around
    topologyNodes.push(node)
    nodeById.set(node.id, node)
  }

  // ── Edges ──
  const edges: TopologyEdge[] = []
  const seen = new Set<string>()
  for (const arrow of arrowGeometry) {
    if (edges.length >= MAX_EDGES) break
    const start = arrow.points[0]!
    const end = arrow.points[arrow.points.length - 1]!
    const resolve = (binding: unknown, point: Point): TopologyNode | null => {
      const boundId =
        typeof binding === 'object' && binding !== null
          ? str(binding as Element, 'elementId')
          : null
      const bound = boundId ? nodeById.get(boundId) : undefined
      if (bound) return bound
      const near = nearestWithin(nodes, point, ENDPOINT_PROXIMITY_PX)
      return near ? (nodeById.get(near.id) ?? null) : null
    }
    const from = resolve(arrow.el['startBinding'], start)
    const to = resolve(arrow.el['endBinding'], end)
    const label = tidy((arrowLabel.get(arrow.id) ?? []).join(' '), MAX_LABEL_CHARS)

    if (!from || !to) {
      const known = from ?? to
      const text = label ? ` labelled "${label}"` : ''
      if (known) {
        freeNotes.push(
          `Unconnected arrow${text}: one end is at ${nodeName(known)}, the other end touches no component`,
        )
      } else if (arrow.points.length >= 2 && str(arrow.el, 'type') === 'arrow') {
        freeNotes.push(`Unconnected arrow${text}: neither end touches a component`)
      }
      continue
    }

    const startHead = arrow.el['startArrowhead'] != null
    const endHead = arrow.el['endArrowhead'] != null
    const type = str(arrow.el, 'type')
    let fromNode = from
    let toNode = to
    let directed = true
    let bidirectional = false
    if (type === 'line' || (!startHead && !endHead)) {
      directed = false
    } else if (startHead && endHead) {
      bidirectional = true
    } else if (startHead) {
      fromNode = to
      toNode = from
    }
    const key = `${fromNode.id}|${toNode.id}|${directed}|${bidirectional}|${label}`
    if (seen.has(key)) continue
    seen.add(key)
    const edge: TopologyEdge = { fromId: fromNode.id, toId: toNode.id, bidirectional, directed }
    if (label) edge.label = label
    edges.push(edge)
  }

  return { nodes: topologyNodes, edges, freeNotes: freeNotes.slice(0, MAX_NOTES) }
}

function smallestGroupName(
  groups: readonly Shape[],
  names: ReadonlyMap<string, string>,
  member: Shape,
  cx: number,
  cy: number,
): string | undefined {
  const group = smallestAround(
    groups.filter((g) => g.id !== member.id),
    cx,
    cy,
  )
  return group ? names.get(group.id) : undefined
}

// ── Text ─────────────────────────────────────────────────────────────────────

const quote = (text: string): string => `"${text}"`
const nodeName = (n: TopologyNode): string => `[${n.shortId}] ${n.label ? quote(n.label) : n.kind}`

function edgeText(edge: TopologyEdge, nodes: ReadonlyMap<string, TopologyNode>): string {
  const from = nodes.get(edge.fromId)
  const to = nodes.get(edge.toId)
  const left = from ? nodeName(from) : '?'
  const right = to ? nodeName(to) : '?'
  const note = edge.label ? quote(edge.label) : ''
  if (!edge.directed) return `${left} ---${note ? ` ${note} ---` : ''} ${right}`
  const arrow = edge.bidirectional
    ? note
      ? `<--${note}-->`
      : '<-->'
    : note
      ? `--${note}-->`
      : '-->'
  return `${left} ${arrow} ${right}`
}

/** The topology as the plain text the interviewer reads. Empty string for an empty board. */
export function renderTopology(topology: SemanticTopology): string {
  const { nodes, edges, freeNotes } = topology
  if (nodes.length === 0 && edges.length === 0 && freeNotes.length === 0) return ''
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const lines: string[] = []
  lines.push(`Components (${nodes.length}):`)
  for (const n of nodes) {
    const group = n.parentFrame ? ` in ${quote(n.parentFrame)}` : ''
    lines.push(
      `  [${n.shortId}] ${n.kind}${n.label ? `: ${quote(n.label)}` : ' (no label)'}${group}`,
    )
  }
  lines.push(`Connections (${edges.length}):`)
  for (const e of edges) lines.push(`  ${edgeText(e, byId)}`)
  if (freeNotes.length > 0) {
    lines.push('Other text and loose arrows on the board:')
    for (const note of freeNotes) lines.push(`  ${quote(note)}`)
  }
  return lines.join('\n')
}

// ── Diff ─────────────────────────────────────────────────────────────────────

export const MAX_DIFF_BULLETS = 40

function edgeKey(edge: TopologyEdge): string {
  if (edge.directed && !edge.bidirectional) return `${edge.fromId}>${edge.toId}`
  const [a, b] = [edge.fromId, edge.toId].sort()
  return `${a}~${b}${edge.directed ? '<>' : ''}`
}

/** What changed between two boards, as short lines for the interviewer. */
export function diffTopologies(prev: SemanticTopology, curr: SemanticTopology): string[] {
  const out: string[] = []
  const before = new Map(prev.nodes.map((n) => [n.id, n]))
  const after = new Map(curr.nodes.map((n) => [n.id, n]))

  for (const n of curr.nodes) {
    const old = before.get(n.id)
    if (!old) {
      out.push(
        `+ Added component: ${nodeName(n)}${n.parentFrame ? ` in ${quote(n.parentFrame)}` : ''}`,
      )
      continue
    }
    if (old.label !== n.label) {
      out.push(
        `~ Renamed component: [${n.shortId}] ${old.label ? quote(old.label) : old.kind} -> ${n.label ? quote(n.label) : n.kind}`,
      )
    }
    if (old.parentFrame !== n.parentFrame) {
      out.push(
        n.parentFrame
          ? `~ Moved ${nodeName(n)} into group ${quote(n.parentFrame)}`
          : `~ Moved ${nodeName(n)} out of group ${quote(old.parentFrame ?? '')}`,
      )
    }
  }
  for (const n of prev.nodes) {
    if (!after.has(n.id)) out.push(`- Removed component: ${n.label ? quote(n.label) : n.kind}`)
  }

  const oldEdges = new Map(prev.edges.map((e) => [edgeKey(e), e]))
  const newEdges = new Map(curr.edges.map((e) => [edgeKey(e), e]))
  for (const [key, edge] of newEdges) {
    const old = oldEdges.get(key)
    if (!old) {
      out.push(`+ Connected: ${edgeText(edge, after)}`)
    } else if ((old.label ?? '') !== (edge.label ?? '') || old.directed !== edge.directed) {
      out.push(`~ Connection changed: ${edgeText(edge, after)}`)
    }
  }
  for (const [key, edge] of oldEdges) {
    if (newEdges.has(key)) continue
    // A removed component takes its connections with it; saying so twice is noise.
    if (!after.has(edge.fromId) || !after.has(edge.toId)) continue
    out.push(`- Removed connection: ${edgeText(edge, before)}`)
  }

  const oldNotes = new Set(prev.freeNotes)
  const newNotes = new Set(curr.freeNotes)
  for (const note of curr.freeNotes)
    if (!oldNotes.has(note)) out.push(`+ Added note: ${quote(note)}`)
  for (const note of prev.freeNotes)
    if (!newNotes.has(note)) out.push(`- Removed note: ${quote(note)}`)

  if (out.length > MAX_DIFF_BULLETS) {
    const extra = out.length - MAX_DIFF_BULLETS
    return [...out.slice(0, MAX_DIFF_BULLETS), `… and ${extra} more changes`]
  }
  return out
}
