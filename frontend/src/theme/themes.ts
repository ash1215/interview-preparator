// The themes the app offers. To add one:
//   1. Copy a file in `styles/themes/` to `styles/themes/<id>.css` and change the colours.
//   2. Add a line to THEMES below.
// That is all: the CSS file is picked up automatically, the picker lists THEMES, and
// `themes.test.ts` fails if a file and a line do not match, if a token is missing, or if text
// on a surface falls under WCAG AA contrast.

export type ColorScheme = 'light' | 'dark'

export interface ThemeDefinition {
  /** Matches the file name `styles/themes/<id>.css` and `data-theme="<id>"` on <html>. */
  readonly id: string
  /** What the picker shows. */
  readonly label: string
  /** Whether the palette is light or dark. The code editor and the whiteboard follow this. */
  readonly scheme: ColorScheme
}

export const THEMES = [
  { id: 'light', label: 'Light', scheme: 'light' },
  { id: 'dark', label: 'Dark', scheme: 'dark' },
  { id: 'high-contrast', label: 'High contrast', scheme: 'dark' },
  { id: 'midnight', label: 'Midnight', scheme: 'dark' },
  { id: 'synthwave', label: 'Synthwave', scheme: 'dark' },
  { id: 'sunset', label: 'Sunset', scheme: 'dark' },
  { id: 'mint', label: 'Mint', scheme: 'light' },
  { id: 'teal', label: 'Clean teal', scheme: 'light' },
  { id: 'guru', label: 'Refactor red', scheme: 'light' },
  { id: 'christmas', label: 'Christmas', scheme: 'dark' },
] as const satisfies readonly ThemeDefinition[]

export type Theme = (typeof THEMES)[number]
export type ThemeId = Theme['id']

/** "Follow the system": light or dark by the operating system's appearance setting. */
export const SYSTEM_CHOICE = 'system'
export type ThemeChoice = ThemeId | typeof SYSTEM_CHOICE

export const DEFAULT_CHOICE: ThemeChoice = SYSTEM_CHOICE
/** What "system" resolves to. */
export const SYSTEM_LIGHT_THEME: ThemeId = 'light'
export const SYSTEM_DARK_THEME: ThemeId = 'dark'

/** localStorage key. `index.html` reads the same key before the first paint. */
export const THEME_STORAGE_KEY = 'ip.theme'

export function themeById(id: ThemeId): Theme {
  const found = THEMES.find((theme) => theme.id === id)
  if (!found) throw new Error(`Unknown theme: ${id}`)
  return found
}

export function isThemeChoice(value: unknown): value is ThemeChoice {
  return value === SYSTEM_CHOICE || THEMES.some((theme) => theme.id === value)
}

/** The theme to paint for a choice. */
export function resolveTheme(choice: ThemeChoice, systemPrefersDark: boolean): Theme {
  if (choice === SYSTEM_CHOICE) {
    return themeById(systemPrefersDark ? SYSTEM_DARK_THEME : SYSTEM_LIGHT_THEME)
  }
  return themeById(choice)
}
