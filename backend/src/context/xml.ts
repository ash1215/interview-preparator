// Escaping for the `<interview_turn>` envelope (PLAN P4.4). Everything the candidate controls goes
// through these two functions, so candidate text cannot close an element or open a new one.
// Only `&` and `<` are escaped in text: `>` cannot start markup, and leaving it alone keeps code
// such as `a >= b` and `->` readable for the model.

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g

export function escapeText(value: string): string {
  return value.replace(CONTROL_CHARS, '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
}

export function escapeAttr(value: string): string {
  return escapeText(value)
    .replace(/"/g, '&quot;')
    .replace(/\r/g, '&#13;')
    .replace(/\n/g, '&#10;')
    .replace(/\t/g, '&#9;')
}

export function attrs(
  pairs: ReadonlyArray<readonly [string, string | number | null | undefined]>,
): string {
  return pairs
    .filter((pair): pair is readonly [string, string | number] => pair[1] != null)
    .map(([key, value]) => ` ${key}="${escapeAttr(String(value))}"`)
    .join('')
}
