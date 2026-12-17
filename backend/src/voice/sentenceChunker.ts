// Cuts streamed reply text into sentences for TTS (DESIGN §9.2 step 3). Abbreviation-aware, so
// "e.g." and "Dr." do not end a sentence; decimals like "3.5" never do either. The first chunk of a
// turn may end early at a clause break, so the first audio starts before the sentence is complete.

/** Abbreviations whose period does not end a sentence (lower case, without the period). */
const ABBREVIATIONS = new Set(['e.g', 'i.e', 'vs', 'dr', 'mr', 'mrs', 'ms', 'fig', 'st', 'approx'])
/** Closing quotes and brackets that stay with the sentence they close. */
const CLOSERS = '"\')]”’»'
/** The first chunk is cut at a clause break once it is at least this long. */
const EARLY_CLAUSE_MIN = 20
/** A first chunk that has no clause break is cut at a space once it is this long. */
const EARLY_SPACE_MAX = 110

function trailingWord(text: string, end: number): string {
  const match = /([A-Za-z.]+)$/.exec(text.slice(0, end))
  return match?.[1] ?? ''
}

function isAbbreviation(text: string, periodIndex: number): boolean {
  const word = trailingWord(text, periodIndex)
  if (word === '') return false
  if (ABBREVIATIONS.has(word.toLowerCase())) return true
  // A single capital letter is an initial ("J. Smith").
  return /^[A-Z]$/.test(word)
}

/** Index just past the end of the first complete sentence in `text`, or -1 when none is complete. */
function sentenceEnd(text: string): number {
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i)
    if (ch === '\n') return i + 1
    if (ch !== '.' && ch !== '!' && ch !== '?') continue
    let j = i + 1
    while (j < text.length && CLOSERS.includes(text.charAt(j))) j++
    // Wait for more text: the next character decides whether this is a sentence end.
    if (j >= text.length) return -1
    if (!/\s/.test(text.charAt(j))) continue // "3.5", "e.g.x", "ok!)"
    if (ch === '.' && isAbbreviation(text, i)) continue
    return j
  }
  return -1
}

/** Index just past the first clause break that leaves at least `EARLY_CLAUSE_MIN` characters, or -1. */
function clauseEnd(text: string): number {
  // "Sure," / "Right;" / "Here:" cut after the mark; " - " or " — " cut after the dash.
  const punctuation = /[,;:](?=\s)/g
  const dash = /\s[—–-](?=\s)/g
  const cuts: number[] = []
  for (let m = punctuation.exec(text); m; m = punctuation.exec(text)) {
    if (m.index + 1 >= EARLY_CLAUSE_MIN) {
      cuts.push(m.index + 1)
      break
    }
  }
  for (let m = dash.exec(text); m; m = dash.exec(text)) {
    if (m.index + 2 >= EARLY_CLAUSE_MIN) {
      cuts.push(m.index + 2)
      break
    }
  }
  if (cuts.length > 0) return Math.min(...cuts)
  if (text.length >= EARLY_SPACE_MAX) {
    const space = text.lastIndexOf(' ', EARLY_SPACE_MAX)
    if (space > EARLY_CLAUSE_MIN) return space + 1
  }
  return -1
}

export class SentenceChunker {
  private buffer = ''
  private firstEmitted = false

  /** Adds streamed text and returns the sentences that are now complete, in order. */
  push(delta: string): string[] {
    this.buffer += delta
    const out: string[] = []
    for (;;) {
      let end = sentenceEnd(this.buffer)
      if (end < 0 && !this.firstEmitted) end = clauseEnd(this.buffer)
      if (end < 0) break
      const sentence = this.buffer.slice(0, end).trim()
      this.buffer = this.buffer.slice(end)
      this.firstEmitted = true
      if (sentence !== '') out.push(sentence)
    }
    return out
  }

  /** The end of the reply: whatever is left, as one last chunk. */
  flush(): string[] {
    const rest = this.buffer.trim()
    this.buffer = ''
    this.firstEmitted = false
    return rest === '' ? [] : [rest]
  }

  /** Drops buffered text without emitting it (a stop). */
  reset(): void {
    this.buffer = ''
    this.firstEmitted = false
  }
}
