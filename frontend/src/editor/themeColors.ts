// Turns the page's colour tokens into the `#rrggbb` form Monaco's theme API wants.

/** `#rgb`, `#rrggbb` or `rgb(r, g, b)` (with or without alpha) as lower-case `#rrggbb`; else null. */
export function cssColorToHex(value: string): string | null {
  const text = value.trim().toLowerCase()
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text)
  if (hex) {
    const digits = hex[1] ?? ''
    if (digits.length === 3) {
      return `#${digits
        .split('')
        .map((d) => d + d)
        .join('')}`
    }
    return `#${digits.slice(0, 6)}`
  }
  const rgb = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})(?:[\s,/]+[\d.]+%?)?\s*\)$/.exec(
    text,
  )
  if (rgb) {
    const channels = [rgb[1], rgb[2], rgb[3]].map((c) => Number(c))
    if (channels.some((c) => c > 255)) return null
    return `#${channels.map((c) => c.toString(16).padStart(2, '0')).join('')}`
  }
  return null
}
