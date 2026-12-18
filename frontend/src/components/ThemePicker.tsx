import { SYSTEM_CHOICE, THEMES, isThemeChoice } from '../theme/themes'
import { useThemeStore } from '../stores/themeStore'

/** Picks the colour theme. "System" follows the operating system's light/dark setting. */
export function ThemePicker() {
  const choice = useThemeStore((s) => s.choice)
  const setChoice = useThemeStore((s) => s.setChoice)
  return (
    <label className="theme-picker">
      <span className="theme-picker__label">Theme</span>
      <select
        className="theme-picker__select"
        value={choice}
        onChange={(event) => {
          const next = event.target.value
          if (isThemeChoice(next)) setChoice(next)
        }}
      >
        <option value={SYSTEM_CHOICE}>System</option>
        {THEMES.map((theme) => (
          <option key={theme.id} value={theme.id}>
            {theme.label}
          </option>
        ))}
      </select>
    </label>
  )
}
