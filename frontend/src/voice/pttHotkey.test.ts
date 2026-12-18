import { describe, expect, it, vi } from 'vitest'
import { attachPttHotkey, isPttHotkeyDown, isPttHotkeyRelease } from './pttHotkey'

const key = (code: string, init: KeyboardEventInit = {}) =>
  new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true, ...init })

function fakeVoice() {
  return { pttDown: vi.fn(), pttUp: vi.fn() }
}

describe('push-to-talk hotkey matching', () => {
  const base = { code: 'KeyM', altKey: true, shiftKey: true, ctrlKey: false, metaKey: false }

  it('matches Alt+Shift+M by the physical key', () => {
    expect(isPttHotkeyDown(base)).toBe(true)
  })

  it('ignores other combinations, so ordinary typing and shortcuts are untouched', () => {
    expect(isPttHotkeyDown({ ...base, altKey: false })).toBe(false)
    expect(isPttHotkeyDown({ ...base, shiftKey: false })).toBe(false)
    expect(isPttHotkeyDown({ ...base, ctrlKey: true })).toBe(false)
    expect(isPttHotkeyDown({ ...base, metaKey: true })).toBe(false)
    expect(isPttHotkeyDown({ ...base, code: 'KeyN' })).toBe(false)
  })

  it('ends the hold on releasing the letter or either modifier', () => {
    for (const code of ['KeyM', 'AltLeft', 'AltRight', 'ShiftLeft', 'ShiftRight']) {
      expect(isPttHotkeyRelease({ code }), code).toBe(true)
    }
    expect(isPttHotkeyRelease({ code: 'KeyA' })).toBe(false)
  })
})

describe('attachPttHotkey', () => {
  it('starts talking on the press, once, and stops on the release', () => {
    const voice = fakeVoice()
    const detach = attachPttHotkey(window, voice)
    const down = key('KeyM', { altKey: true, shiftKey: true })
    window.dispatchEvent(down)
    window.dispatchEvent(key('KeyM', { altKey: true, shiftKey: true, repeat: true }))
    expect(voice.pttDown).toHaveBeenCalledTimes(1)
    expect(down.defaultPrevented).toBe(true) // no "µ" typed into a focused field

    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyM' }))
    expect(voice.pttUp).toHaveBeenCalledTimes(1)
    detach()
  })

  it('does not start on a plain M or on Alt+M alone', () => {
    const voice = fakeVoice()
    const detach = attachPttHotkey(window, voice)
    window.dispatchEvent(key('KeyM'))
    window.dispatchEvent(key('KeyM', { altKey: true }))
    expect(voice.pttDown).not.toHaveBeenCalled()
    detach()
  })

  it('stops talking when the window loses focus, so a missed key-up cannot leave the mic open', () => {
    const voice = fakeVoice()
    const detach = attachPttHotkey(window, voice)
    window.dispatchEvent(key('KeyM', { altKey: true, shiftKey: true }))
    window.dispatchEvent(new Event('blur'))
    expect(voice.pttUp).toHaveBeenCalledTimes(1)
    detach()
  })

  it('releases and stops listening when detached', () => {
    const voice = fakeVoice()
    const detach = attachPttHotkey(window, voice)
    detach()
    expect(voice.pttUp).toHaveBeenCalledTimes(1) // unmounting mid-hold closes the mic
    window.dispatchEvent(key('KeyM', { altKey: true, shiftKey: true }))
    expect(voice.pttDown).not.toHaveBeenCalled()
  })
})
