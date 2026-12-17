import type { DimensionScore } from '@ip/shared'

// The chart is wider than it is tall: labels sit left and right of the shape and need the room.
const WIDTH = 520
const HEIGHT = 300
const CENTER_X = WIDTH / 2
const CENTER_Y = HEIGHT / 2
const RADIUS = 100
const LABEL_RADIUS = RADIUS + 22
const MAX_SCORE = 5

function point(index: number, count: number, radius: number): [number, number] {
  // Start at the top and go clockwise.
  const angle = (Math.PI * 2 * index) / count - Math.PI / 2
  return [CENTER_X + radius * Math.cos(angle), CENTER_Y + radius * Math.sin(angle)]
}

function path(points: [number, number][]): string {
  return (
    points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ') +
    ' Z'
  )
}

/** Dimension scores on one chart. The same numbers are in the list beside it, so this is a summary. */
export function DimensionRadar({ dimensions }: { dimensions: readonly DimensionScore[] }) {
  const count = dimensions.length
  if (count === 0) return null
  const summary = dimensions.map((d) => `${d.label} ${d.score} of ${MAX_SCORE}`).join(', ')
  const rings = Array.from({ length: MAX_SCORE }, (_, i) => i + 1)

  return (
    <svg
      className="radar"
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      role="img"
      aria-label={`Dimension scores: ${summary}`}
    >
      {rings.map((ring) => (
        <path
          key={ring}
          className="radar__ring"
          d={path(dimensions.map((_, i) => point(i, count, (RADIUS * ring) / MAX_SCORE)))}
        />
      ))}
      {dimensions.map((d, i) => {
        const [x, y] = point(i, count, RADIUS)
        return <line key={d.id} className="radar__axis" x1={CENTER_X} y1={CENTER_Y} x2={x} y2={y} />
      })}
      <path
        className="radar__shape"
        d={path(dimensions.map((d, i) => point(i, count, (RADIUS * d.score) / MAX_SCORE)))}
      />
      {dimensions.map((d, i) => {
        const [x, y] = point(i, count, (RADIUS * d.score) / MAX_SCORE)
        return <circle key={d.id} className="radar__dot" cx={x} cy={y} r={3} />
      })}
      {dimensions.map((d, i) => {
        const [x, y] = point(i, count, LABEL_RADIUS)
        const anchor = Math.abs(x - CENTER_X) < 8 ? 'middle' : x > CENTER_X ? 'start' : 'end'
        return (
          <text key={d.id} className="radar__label" x={x} y={y} textAnchor={anchor} dy="0.35em">
            {d.label.length > 22 ? `${d.label.slice(0, 21)}…` : d.label}
          </text>
        )
      })}
    </svg>
  )
}
