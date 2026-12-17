// Turns reply text into something a TTS engine should say (DESIGN §9.2 step 2): markdown and code
// removed, complexity and acronyms spelled out. The chat keeps the original text; only audio uses this.

const CODE_NOTE = " I've put a snippet in the chat. "

const PERCENTILES: Record<string, string> = {
  '50': 'fifty',
  '75': 'seventy-five',
  '90': 'ninety',
  '95': 'ninety-five',
  '99': 'ninety-nine',
}

const ACRONYMS: Array<[RegExp, string]> = [
  [/\bSQL\b/g, 'sequel'],
  [/\bAPIs\b/g, 'A P Is'],
  [/\bAPI\b/g, 'A P I'],
  [/\bQPS\b/g, 'Q P S'],
  [/\bTTL\b/g, 'T T L'],
  [/\bCDN\b/g, 'C D N'],
  [/\bTCP\b/g, 'T C P'],
  [/\bHTTP\b/g, 'H T T P'],
  [/\bgRPC\b/g, 'G R P C'],
  [/\bJSON\b/g, 'jason'],
  [/\bCPU\b/g, 'C P U'],
  [/\bRAM\b/g, 'ram'],
  [/\bSSD\b/g, 'S S D'],
  [/\bLRU\b/g, 'L R U'],
  [/\bOOP\b/g, 'O O P'],
]

/** Complexity notation, most specific first. */
const BIG_O: Array<[RegExp, string]> = [
  [/\bO\(\s*n\s*\*?\s*log\s*\(?\s*n\s*\)?\s*\)/gi, 'big O of n log n'],
  [/\bO\(\s*n\s*\^?\s*2\s*\)/gi, 'big O of n squared'],
  [/\bO\(\s*n\s*\^?\s*3\s*\)/gi, 'big O of n cubed'],
  [/\bO\(\s*log\s*n\s*\)/gi, 'big O of log n'],
  [/\bO\(\s*1\s*\)/g, 'big O of 1'],
  [/\bO\(\s*n\s*\)/g, 'big O of n'],
  [/\bO\(\s*([^()]{1,24})\)/g, 'big O of $1'],
]

export function sanitizeForSpeech(text: string): string {
  let s = text

  // Code first: a fenced block (closed or still open at the end) becomes one short note.
  s = s.replace(/```[\s\S]*?```/g, CODE_NOTE)
  s = s.replace(/```[\s\S]*$/g, CODE_NOTE)

  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // [label](url) -> label
  s = s.replace(/^#{1,6}\s+/gm, '') // headings
  s = s.replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '') // list markers
  s = s.replace(/`([^`]+)`/g, '$1') // inline code
  s = s.replace(/\*\*([^*]+)\*\*/g, '$1') // bold
  s = s.replace(/__([^_]+)__/g, '$1')
  s = s.replace(/\*([^*\n]+)\*/g, '$1') // italics
  s = s.replace(/(^|[^\w])_([^_\n]+)_(?!\w)/g, '$1$2')
  s = s.replace(/<[^>]+>/g, '') // stray html
  s = s.replace(/\|+/g, ' ') // table pipes
  s = s.replace(/-{3,}/g, ' ') // rules
  s = s.replace(/→|->/g, ', then ')

  for (const [pattern, spoken] of BIG_O) s = s.replace(pattern, spoken)
  s = s.replace(/\bp(\d{2})\b/g, (match, digits: string) => {
    const word = PERCENTILES[digits]
    return word ? `P ${word}` : match
  })
  for (const [pattern, spoken] of ACRONYMS) s = s.replace(pattern, spoken)

  return s.replace(/\s+/g, ' ').trim()
}
