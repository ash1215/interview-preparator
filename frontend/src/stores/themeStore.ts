// Which theme is chosen and which one is painted. The choice is saved on this computer; "system"
// follows the operating system's light/dark setting and keeps following it while the app is open.
import { create } from 'zustand'
import {
  DEFAULT_CHOICE,
  SYSTEM_CHOICE,
  THEME_STORAGE_KEY,
  isThemeChoice,
  resolveTheme,
  type ColorScheme,
  type ThemeChoice,
  type ThemeId,
} from '../theme/themes'

const DARK_QUERY = '(prefers-color-scheme: dark)'

function systemPrefersDark(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(DARK_QUERY).matches
}

function readChoice(): ThemeChoice {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY)
    return isThemeChoice(stored) ? stored : DEFAULT_CHOICE
  } catch {
    return DEFAULT_CHOICE
  }
}

interface Resolved {
  choice: ThemeChoice
  /** The theme actually painted: the choice, or light/dark when the choice is "system". */
  theme: ThemeId
  scheme: ColorScheme
}

function resolve(choice: ThemeChoice): Resolved {
  const definition = resolveTheme(choice, systemPrefersDark())
  return { choice, theme: definition.id, scheme: definition.scheme }
}

function paint(theme: ThemeId): void {
  document.documentElement.dataset.theme = theme
}

interface ThemeState extends Resolved {
  setChoice(choice: ThemeChoice): void
}

export const useThemeStore = create<ThemeState>((set) => ({
  ...resolve(readChoice()),
  setChoice(choice) {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, choice)
    } catch {
      // Private mode or a full disk: the theme still applies for this visit.
    }
    const next = resolve(choice)
    paint(next.theme)
    set(next)
  },
}))

/**
 * Paints the saved theme and follows the system setting while the choice is "system".
 * Call once at startup. Returns a function that stops following.
 */
export function initTheme(): () => void {
  paint(useThemeStore.getState().theme)
  if (typeof window.matchMedia !== 'function') return () => undefined
  const query = window.matchMedia(DARK_QUERY)
  const onChange = (): void => {
    const { choice } = useThemeStore.getState()
    if (choice !== SYSTEM_CHOICE) return
    const next = resolve(choice)
    paint(next.theme)
    useThemeStore.setState(next)
  }
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

/** The light/dark scheme painted right now, for code that creates something (an editor, a board). */
export function currentScheme(): ColorScheme {
  return useThemeStore.getState().scheme
}
