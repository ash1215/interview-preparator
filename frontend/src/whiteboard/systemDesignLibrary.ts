// The shapes offered in the whiteboard's library tab (PLAN P9.1): the boxes a system-design
// drawing is made of. Each carries `customData.ipKind`, which the server reads to say "this is a
// cache" instead of "this is a rectangle".
//
// Built with Excalidraw's own element converter when the board loads, so the elements are always
// valid for the installed version. `convert` is passed in so this file does not import Excalidraw.

export interface LibraryShape {
  kind: string
  label: string
  type: 'rectangle' | 'ellipse' | 'diamond'
  width: number
  height: number
  background: string
  stroke: string
  dashed?: boolean
  rounded?: boolean
}

export const SYSTEM_DESIGN_SHAPES: readonly LibraryShape[] = [
  {
    kind: 'client',
    label: 'Client',
    type: 'ellipse',
    width: 130,
    height: 70,
    background: '#d0ebff',
    stroke: '#1971c2',
  },
  {
    kind: 'load_balancer',
    label: 'Load Balancer',
    type: 'diamond',
    width: 170,
    height: 100,
    background: '#ffe8cc',
    stroke: '#e8590c',
  },
  {
    kind: 'api_gateway',
    label: 'API Gateway',
    type: 'rectangle',
    width: 150,
    height: 70,
    background: '#e5dbff',
    stroke: '#6741d9',
    rounded: true,
  },
  {
    kind: 'service',
    label: 'Service',
    type: 'rectangle',
    width: 140,
    height: 70,
    background: '#d3f9d8',
    stroke: '#2f9e44',
    rounded: true,
  },
  {
    kind: 'worker',
    label: 'Worker',
    type: 'rectangle',
    width: 130,
    height: 60,
    background: '#c3fae8',
    stroke: '#0c8599',
    rounded: true,
  },
  {
    kind: 'database',
    label: 'Database',
    type: 'rectangle',
    width: 140,
    height: 80,
    background: '#fff3bf',
    stroke: '#f08c00',
    rounded: true,
  },
  {
    kind: 'cache',
    label: 'Cache',
    type: 'rectangle',
    width: 130,
    height: 60,
    background: '#ffe3e3',
    stroke: '#e03131',
    rounded: true,
  },
  {
    kind: 'queue',
    label: 'Message Queue',
    type: 'rectangle',
    width: 190,
    height: 50,
    background: '#fff0f6',
    stroke: '#c2255c',
  },
  {
    kind: 'object_storage',
    label: 'Object Storage',
    type: 'rectangle',
    width: 160,
    height: 70,
    background: '#f1f3f5',
    stroke: '#495057',
    rounded: true,
  },
  {
    kind: 'cdn',
    label: 'CDN',
    type: 'ellipse',
    width: 120,
    height: 70,
    background: '#eebefa',
    stroke: '#9c36b5',
  },
  {
    kind: 'external',
    label: 'External Service',
    type: 'rectangle',
    width: 170,
    height: 70,
    background: 'transparent',
    stroke: '#868e96',
    dashed: true,
  },
  {
    kind: 'boundary',
    label: 'Region / VPC',
    type: 'rectangle',
    width: 420,
    height: 240,
    background: 'transparent',
    stroke: '#868e96',
    dashed: true,
  },
]

type Skeleton = Record<string, unknown>
type Convert = (skeletons: Skeleton[]) => readonly Record<string, unknown>[]

export interface LibraryItem {
  id: string
  status: 'unpublished'
  created: number
  name: string
  elements: readonly Record<string, unknown>[]
}

export function buildSystemDesignLibrary(convert: Convert): LibraryItem[] {
  return SYSTEM_DESIGN_SHAPES.map((shape) => {
    const elements = convert([
      {
        type: shape.type,
        x: 0,
        y: 0,
        width: shape.width,
        height: shape.height,
        backgroundColor: shape.background,
        strokeColor: shape.stroke,
        fillStyle: 'solid',
        strokeStyle: shape.dashed ? 'dashed' : 'solid',
        roundness: shape.rounded ? { type: 3 } : null,
        customData: { ipKind: shape.kind },
        label: { text: shape.label, fontSize: 16 },
      },
    ])
    return {
      id: `ip-sd-${shape.kind}`,
      status: 'unpublished',
      created: 1,
      name: shape.label,
      elements,
    }
  })
}
