// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { contrastRatio } from '../test/contrast'
import {
  DEFAULT_CHOICE,
  SYSTEM_CHOICE,
  SYSTEM_DARK_THEME,
  SYSTEM_LIGHT_THEME,
  THEMES,
  THEME_STORAGE_KEY,
  isThemeChoice,
  resolveTheme,
  themeById,
} from './themes'
import {
  AA,
  COLOR_ONLY_TOKENS,
  CONTRAST_PAIRS,
  SHARED_TOKENS,
  THEME_TOKENS,
  type ThemeToken,
} from './tokens'

// Read from disk: Vitest does not hand back the text of a CSS file imported with ?raw.
const read = (relative: string): string => readFileSync(new URL(relative, import.meta.url), 'utf8')
const themesDir = new URL('../styles/themes/', import.meta.url)
const fileById = new Map(
  readdirSync(themesDir)
    .filter((name) => name.endsWith('.css'))
    .map((name) => [name.replace(/\.css$/, ''), read(`../styles/themes/${name}`)] as const),
)
const styles = read('../styles.css')
const indexHtml = read('../../index.html')

/** `--name: value;` pairs of one theme file. */
function tokensOf(css: string): Map<string, string> {
  const found = new Map<string, string>()
  for (const match of css.matchAll(/--([a-z-]+):\s*([^;]+);/g)) {
    found.set(match[1] ?? '', (match[2] ?? '').trim())
  }
  return found
}

describe('the theme list and the theme files', () => {
  it('has a unique id for every theme', () => {
    const ids = THEMES.map((t) => t.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('has one CSS file per listed theme and no unlisted files', () => {
    expect([...fileById.keys()].sort()).toEqual(THEMES.map((t) => t.id).sort())
  })

  it.each(THEMES.map((t) => [t.id, t] as const))('%s: selector and color-scheme match', (id, t) => {
    const css = fileById.get(id) ?? ''
    expect(css).toContain(`:root[data-theme='${id}']`)
    expect(css).toMatch(new RegExp(`color-scheme:\\s*${t.scheme};`))
  })
})

describe.each(THEMES.map((t) => t.id))('theme %s', (id) => {
  const tokens = tokensOf(fileById.get(id) ?? '')

  it('defines every token, and nothing else', () => {
    expect([...tokens.keys()].sort()).toEqual([...THEME_TOKENS].sort())
  })

  it('writes every colour as hex, so the editor theme can use it', () => {
    for (const name of COLOR_ONLY_TOKENS) {
      expect(tokens.get(name), `--${name}`).toMatch(/^#[0-9a-f]{6}$/i)
    }
  })

  it('reaches WCAG AA (4.5:1) on every pair the interface draws', () => {
    const failures: string[] = []
    for (const [fg, bg] of CONTRAST_PAIRS) {
      const ratio = contrastRatio(tokens.get(fg) ?? '#000000', tokens.get(bg) ?? '#000000')
      if (ratio < AA) failures.push(`${fg} on ${bg}: ${ratio.toFixed(2)}`)
    }
    expect(failures).toEqual([])
  })
})

describe('styles.css', () => {
  const css = styles.replace(/\/\*[\s\S]*?\*\//g, '')

  it('only uses tokens that every theme defines', () => {
    const known = new Set<string>([...THEME_TOKENS, ...SHARED_TOKENS])
    const used = new Set([...css.matchAll(/var\(--([a-z-]+)/g)].map((m) => m[1] ?? ''))
    expect([...used].filter((name) => !known.has(name))).toEqual([])
  })

  it('has no colour of its own: components take colours from the tokens', () => {
    // The one exception: the whiteboard picture is a PNG on white in every theme.
    const literals = [...css.matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/g)].map((m) => m[0])
    expect(literals).toEqual(['#fff'])
  })

  it('uses every colour token at least once, or the token is dead weight', () => {
    const used = new Set([...css.matchAll(/var\(--([a-z-]+)/g)].map((m) => m[1]))
    const unused = THEME_TOKENS.filter((name: ThemeToken) => !used.has(name))
    expect(unused).toEqual([])
  })
})

describe('resolving a choice', () => {
  it('maps "system" to light or dark by the system setting', () => {
    expect(resolveTheme(SYSTEM_CHOICE, false).id).toBe(SYSTEM_LIGHT_THEME)
    expect(resolveTheme(SYSTEM_CHOICE, true).id).toBe(SYSTEM_DARK_THEME)
  })

  it('returns a named theme as it is, whatever the system says', () => {
    expect(resolveTheme('synthwave', false).id).toBe('synthwave')
    expect(resolveTheme('mint', true).scheme).toBe('light')
  })

  it('knows light and dark themes apart', () => {
    expect(themeById(SYSTEM_LIGHT_THEME).scheme).toBe('light')
    expect(themeById(SYSTEM_DARK_THEME).scheme).toBe('dark')
  })

  it('accepts only known choices', () => {
    expect(isThemeChoice('system')).toBe(true)
    expect(isThemeChoice('christmas')).toBe(true)
    expect(isThemeChoice('nope')).toBe(false)
    expect(isThemeChoice(null)).toBe(false)
    expect(DEFAULT_CHOICE).toBe('system')
  })
})

describe('index.html', () => {
  it('paints the saved theme before the app loads, with the same key and rule as the store', () => {
    expect(indexHtml).toContain(`'${THEME_STORAGE_KEY}'`)
    expect(indexHtml).toContain(`'${SYSTEM_CHOICE}'`)
    expect(indexHtml).toContain(`dark ? '${SYSTEM_DARK_THEME}' : '${SYSTEM_LIGHT_THEME}'`)
    expect(indexHtml).toContain('prefers-color-scheme: dark')
  })
})
