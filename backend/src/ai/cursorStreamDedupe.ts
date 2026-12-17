// Cursor's stream-json repeats text (PLAN P3.8). Verified against real captures in __fixtures__:
//   - live delta:               timestamp_ms present, model_call_id absent   -> emit
//   - pre-tool buffered flush:  timestamp_ms present, model_call_id present  -> skip (repeats deltas)
//   - end-of-turn full message: timestamp_ms absent                          -> skip (repeats deltas)
// Thinking deltas are a separate event type and are only forwarded as thinking.

type JsonObject = Record<string, unknown>

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Returns the text of a genuine live assistant delta, or `null` for anything that must be skipped. */
export function extractCursorTextDelta(event: unknown): string | null {
  if (!isObject(event) || event.type !== 'assistant') return null
  if (!('timestamp_ms' in event) || 'model_call_id' in event) return null
  const message = event.message
  if (!isObject(message) || !Array.isArray(message.content)) return null
  const text = message.content
    .filter(
      (block): block is { type: 'text'; text: string } =>
        isObject(block) && block.type === 'text' && typeof block.text === 'string',
    )
    .map((block) => block.text)
    .join('')
  return text.length > 0 ? text : null
}

/** Returns the text of a thinking delta, or `null`. */
export function extractCursorThinkingDelta(event: unknown): string | null {
  if (!isObject(event) || event.type !== 'thinking' || event.subtype !== 'delta') return null
  return typeof event.text === 'string' && event.text.length > 0 ? event.text : null
}
