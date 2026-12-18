import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { useThemeStore } from '../stores/themeStore'
import { THEMES } from '../theme/themes'
import { ThemePicker } from './ThemePicker'

beforeEach(() => {
  window.localStorage.clear()
  useThemeStore.getState().setChoice('system')
})

describe('ThemePicker', () => {
  it('offers "System" first and then every theme in the list', () => {
    render(<ThemePicker />)
    const labels = screen.getAllByRole('option').map((option) => option.textContent)
    expect(labels).toEqual(['System', ...THEMES.map((theme) => theme.label)])
  })

  it('is a labelled control, so a screen reader announces what it changes', () => {
    render(<ThemePicker />)
    expect(screen.getByRole('combobox', { name: 'Theme' })).toBeTruthy()
  })

  it('applies the theme that is picked', () => {
    render(<ThemePicker />)
    fireEvent.change(screen.getByRole('combobox', { name: 'Theme' }), {
      target: { value: 'christmas' },
    })
    expect(document.documentElement.dataset.theme).toBe('christmas')
    expect(useThemeStore.getState().choice).toBe('christmas')
    expect((screen.getByRole('combobox', { name: 'Theme' }) as HTMLSelectElement).value).toBe(
      'christmas',
    )
  })

  it('ignores a value that is not a theme', () => {
    render(<ThemePicker />)
    fireEvent.change(screen.getByRole('combobox', { name: 'Theme' }), {
      target: { value: 'system' },
    })
    expect(useThemeStore.getState().choice).toBe('system')
  })
})
