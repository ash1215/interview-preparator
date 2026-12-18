import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { THEME_STORAGE_KEY } from '../theme/themes'

/** A matchMedia stand-in whose dark/light answer the test flips. */
function fakeSystem(initialDark: boolean) {
  let dark = initialDark
  const listeners = new Set<() => void>()
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query.includes('dark') && dark
    },
    media: query,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  }))
  return {
    set(next: boolean) {
      dark = next
      for (const listener of [...listeners]) listener()
    },
    listenerCount: () => listeners.size,
  }
}

/** A fresh copy of the store, as the app sees it when the page loads. */
async function load() {
  vi.resetModules()
  return import('./themeStore')
}

beforeEach(() => {
  window.localStorage.clear()
  delete document.documentElement.dataset.theme
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the theme store', () => {
  it('starts on "system", which is light when the system is light', async () => {
    fakeSystem(false)
    const { useThemeStore } = await load()
    expect(useThemeStore.getState()).toMatchObject({
      choice: 'system',
      theme: 'light',
      scheme: 'light',
    })
  })

  it('resolves "system" to dark when the system is dark', async () => {
    fakeSystem(true)
    const { useThemeStore } = await load()
    expect(useThemeStore.getState()).toMatchObject({ choice: 'system', theme: 'dark' })
  })

  it('works where matchMedia does not exist', async () => {
    vi.stubGlobal('matchMedia', undefined)
    const { useThemeStore, initTheme } = await load()
    expect(useThemeStore.getState().theme).toBe('light')
    expect(() => initTheme()()).not.toThrow()
  })

  it('applies a chosen theme to the page and remembers it', async () => {
    fakeSystem(false)
    const { useThemeStore } = await load()
    useThemeStore.getState().setChoice('synthwave')
    expect(document.documentElement.dataset.theme).toBe('synthwave')
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('synthwave')
    expect(useThemeStore.getState()).toMatchObject({ choice: 'synthwave', scheme: 'dark' })
  })

  it('restores the remembered choice on the next load', async () => {
    fakeSystem(false)
    window.localStorage.setItem(THEME_STORAGE_KEY, 'mint')
    const { useThemeStore, initTheme } = await load()
    initTheme()
    expect(useThemeStore.getState()).toMatchObject({ choice: 'mint', scheme: 'light' })
    expect(document.documentElement.dataset.theme).toBe('mint')
  })

  it('ignores a remembered theme that no longer exists', async () => {
    fakeSystem(false)
    window.localStorage.setItem(THEME_STORAGE_KEY, 'removed-theme')
    const { useThemeStore } = await load()
    expect(useThemeStore.getState().choice).toBe('system')
  })

  it('still applies a choice when storage is unavailable', async () => {
    fakeSystem(false)
    const { useThemeStore } = await load()
    vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    expect(() => useThemeStore.getState().setChoice('sunset')).not.toThrow()
    expect(document.documentElement.dataset.theme).toBe('sunset')
    vi.restoreAllMocks()
  })

  it('follows the system while the choice is "system"', async () => {
    const system = fakeSystem(false)
    const { useThemeStore, initTheme } = await load()
    const stop = initTheme()
    expect(document.documentElement.dataset.theme).toBe('light')

    system.set(true)
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(useThemeStore.getState().scheme).toBe('dark')

    stop()
    expect(system.listenerCount()).toBe(0)
  })

  it('does not let a system change override an explicit choice', async () => {
    const system = fakeSystem(false)
    const { useThemeStore, initTheme } = await load()
    initTheme()
    useThemeStore.getState().setChoice('christmas')
    system.set(true)
    system.set(false)
    expect(document.documentElement.dataset.theme).toBe('christmas')
  })

  it('goes back to following the system when "system" is chosen again', async () => {
    const system = fakeSystem(true)
    const { useThemeStore, initTheme } = await load()
    initTheme()
    useThemeStore.getState().setChoice('mint')
    useThemeStore.getState().setChoice('system')
    expect(document.documentElement.dataset.theme).toBe('dark')
    system.set(false)
    expect(document.documentElement.dataset.theme).toBe('light')
  })
})
