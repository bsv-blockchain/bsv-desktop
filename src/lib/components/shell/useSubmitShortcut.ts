/**
 * Cmd+Enter (macOS) or Ctrl+Enter (elsewhere) submits a sheet's form, as in Raycast's forms.
 * Opt in from the sheet that owns the form, enabled only while that sheet is open:
 *
 *   useSubmitShortcut(save, open && canSave)
 *
 * It works from any field in the sheet, text areas included. A press another handler already
 * took (defaultPrevented), a repeat or an IME composition is ignored.
 *
 * SAFETY: never use this for approving a payment or granting a permission. Those must stay a
 * deliberate click or Enter on the named button, never a shortcut that can fire from a text field.
 */
import { useEffect, useRef } from 'react'
import { isMacPlatform, isSubmitShortcut } from './shortcuts'

export function useSubmitShortcut(onSubmit: () => void, enabled: boolean): void {
  const latest = useRef(onSubmit)
  latest.current = onSubmit
  useEffect(() => {
    if (!enabled) return
    const mac = isMacPlatform()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing || !isSubmitShortcut(event, mac)) return
      event.preventDefault()
      latest.current()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [enabled])
}
