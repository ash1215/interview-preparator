// The design tokens every theme file must define, and the contrast each pair of them must reach.
// Components only ever use these names (`var(--text)`, `var(--surface)`, ...), never a colour.

/** Colour tokens. `bg-image` and `bg-size` are the page background's decoration, not colours. */
export const THEME_TOKENS = [
  'bg',
  'bg-image',
  'bg-size',
  'surface',
  'text',
  'muted',
  'border',
  'accent',
  'accent-text',
  'danger',
  'danger-bg',
  'danger-border',
  'danger-text',
  'ok',
  'ok-bg',
  'ok-border',
  'ok-text',
  'caution',
  'warn-bg',
  'warn-border',
  'info-bg',
  'info-border',
  'bubble-you',
  'bubble-ai',
] as const

export type ThemeToken = (typeof THEME_TOKENS)[number]

/** Tokens that hold a plain colour, so a test can measure them. */
export const COLOR_ONLY_TOKENS: readonly ThemeToken[] = THEME_TOKENS.filter(
  (token) => token !== 'bg-image' && token !== 'bg-size',
)

/** Non-colour tokens that stay the same in every theme (defined once, in styles.css). */
export const SHARED_TOKENS = ['radius'] as const

/** WCAG 2.x AA for normal text. */
export const AA = 4.5

/** [foreground, background]: the pairs the interface actually draws. Each must reach AA. */
// The code editor is drawn on --surface, highlights the current line with --bg, and colours its
// syntax with muted, accent, ok, caution and text: all of those are measured against both below.
export const CONTRAST_PAIRS: ReadonlyArray<readonly [ThemeToken, ThemeToken]> = [
  ['text', 'bg'],
  ['text', 'surface'],
  ['muted', 'bg'],
  ['muted', 'surface'],
  ['accent', 'bg'],
  ['accent', 'surface'],
  ['accent-text', 'accent'],
  ['danger', 'bg'],
  ['danger', 'surface'],
  ['ok', 'bg'],
  ['ok', 'surface'],
  ['caution', 'bg'],
  ['caution', 'surface'],
  ['text', 'warn-bg'],
  ['text', 'info-bg'],
  ['text', 'bubble-you'],
  ['text', 'bubble-ai'],
  ['muted', 'bubble-you'],
  ['muted', 'bubble-ai'],
  ['ok-text', 'ok-bg'],
  ['danger-text', 'danger-bg'],
]
