// A hold-to-talk key for push-to-talk, so the candidate can speak without leaving the editor or
// the whiteboard (PLAN P11.8). Hold Alt+Shift+M to talk, release to send.
//
// The physical key (`code`) is matched, not the character: on macOS Alt+M types "µ", and with
// Shift held the character changes again. `preventDefault` on keydown also keeps that character out
// of a focused text field.

export const PTT_HOTKEY_LABEL = 'Alt+Shift+M'
/** The value for `aria-keyshortcuts`. */
export const PTT_HOTKEY_ARIA = 'Alt+Shift+M'

export interface HotkeyEvent {
  code: string
  altKey: boolean
  shiftKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  repeat?: boolean
}

export function isPttHotkeyDown(e: HotkeyEvent): boolean {
  return e.code === 'KeyM' && e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey
}

/** Releasing the letter or either modifier ends the hold, whichever comes first. */
export function isPttHotkeyRelease(e: Pick<HotkeyEvent, 'code'>): boolean {
  return (
    e.code === 'KeyM' ||
    e.code === 'AltLeft' ||
    e.code === 'AltRight' ||
    e.code === 'ShiftLeft' ||
    e.code === 'ShiftRight'
  )
}

interface PttTarget {
  pttDown(): void
  pttUp(): void
}

/**
 * Listens on `target` (the window) and drives `voice`. Returns the function that removes the
 * listeners. A release is also sent when the window loses focus, so the microphone is never left
 * open because a key-up went to another app. `pttUp` ignores a release when nothing is held, so
 * ordinary Shift and Alt presses are harmless.
 */
export function attachPttHotkey(target: Window, voice: PttTarget): () => void {
  const onKeyDown = (e: KeyboardEvent): void => {
    if (!isPttHotkeyDown(e)) return
    e.preventDefault()
    if (!e.repeat) voice.pttDown()
  }
  const onKeyUp = (e: KeyboardEvent): void => {
    if (isPttHotkeyRelease(e)) voice.pttUp()
  }
  const onBlur = (): void => voice.pttUp()

  target.addEventListener('keydown', onKeyDown)
  target.addEventListener('keyup', onKeyUp)
  target.addEventListener('blur', onBlur)
  return () => {
    target.removeEventListener('keydown', onKeyDown)
    target.removeEventListener('keyup', onKeyUp)
    target.removeEventListener('blur', onBlur)
    // Unmounting mid-hold (the mode changed, or the reply started) must not leave the mic open.
    voice.pttUp()
  }
}
