/**
 * A page's search field, kept within reach of the keyboard, after Raycast:
 *   - "/" focuses it, when focus isn't already in a text field and no sheet or menu is open;
 *   - Esc clears it, or leaves it when it is already empty;
 *   - Down moves into the results (`onDown` focuses the list and says whether it could).
 * The field shows a quiet "/" hint and announces the shortcut with aria-keyshortcuts. It is
 * never focused on load.
 */
import { alpha, type Theme } from '@mui/material/styles'
import { useEffect, useRef, type KeyboardEvent } from 'react'
import { Box, InputAdornment } from '@mui/material'
import { hasOpenOverlay, isTypingTarget } from '../../components/shell/shortcuts'

/** "/" with no modifier, pressed outside a text field. */
export function isSearchSlash(event: { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; target: EventTarget | null }): boolean {
  return event.key === '/' && !event.altKey && !event.ctrlKey && !event.metaKey && !isTypingTarget(event.target)
}

/** What Esc does in the search field: clear what was typed, or leave an empty field. */
export function searchEscape(value: string): 'clear' | 'blur' {
  return value ? 'clear' : 'blur'
}

export function useSearchField({ value, onChange, onDown }: { value: string; onChange: (next: string) => void; onDown?: () => boolean }) {
  const inputRef = useRef<HTMLInputElement | null>(null)
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || !isSearchSlash(event) || hasOpenOverlay()) return
      const input = inputRef.current
      if (!input || !input.isConnected || input.disabled) return
      event.preventDefault()
      input.focus()
      input.select()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (searchEscape(value) === 'clear') onChange('')
      else inputRef.current?.blur()
    } else if (event.key === 'ArrowDown' && !event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
      if (onDown?.()) event.preventDefault()
    }
  }

  return {
    inputRef,
    /** for the TextField's input element */
    inputProps: { 'aria-keyshortcuts': '/', onKeyDown },
    /** the "/" hint, for the end of the field (hidden once something is typed) */
    endAdornment: value ? undefined : <SearchHint />,
  }
}

export function SearchHint() {
  return <InputAdornment position="end" aria-hidden="true">
    <Box component="kbd" sx={{ minWidth: 20, px: 0.5, display: 'inline-flex', justifyContent: 'center', fontFamily: 'inherit', typography: 'caption', lineHeight: 1.6, color: 'text.secondary', bgcolor: theme => theme.tokens.fill, borderRadius: 1.5 }}>/</Box>
  </InputAdornment>
}

/**
 * A search field inside a page (Apps, Activity, Settings): quiet, so it doesn't read as the
 * header's global search. No fill and no edge at rest, the words inside as a placeholder (pass
 * the same words as `aria-label`), a faint fill on hover, and when focused a soft fill with the
 * focus ring around the whole field (not the inner input).
 */
export const pageSearchSx = {
  '& .MuiOutlinedInput-root': {
    bgcolor: 'transparent', borderRadius: 2.5,
    '& .MuiOutlinedInput-notchedOutline': { border: 0 },
    '&:hover': { bgcolor: (theme: Theme) => alpha(theme.palette.text.primary, 0.03) },
    '&.Mui-focused': { bgcolor: (theme: Theme) => alpha(theme.palette.text.primary, 0.05), outline: '2px solid', outlineColor: (theme: Theme) => theme.tokens.focusRing, outlineOffset: 0 },
    '& input:focus-visible': { outline: 'none' },
  },
  '& .MuiInputAdornment-positionStart': { color: 'text.secondary' },
  '& input::placeholder': { color: 'text.secondary', opacity: 1 },
} as const

/** How fast the search opens and closes (Apple's sheet curve); none with reduced motion. */
const EXPAND_TRANSITION = 'width 240ms cubic-bezier(0.32, 0.72, 0, 1)'
/** While nothing is typed and focus is elsewhere, the search is only its icon. */
const COLLAPSED = '&:not(:focus-within):has(input:placeholder-shown)'

/**
 * A page's search as an icon that opens into the field (as Linear's and Raycast's do): at rest a
 * round icon button as tall as the field (no fill until hovered) with the magnifier; focus (click, Tab or "/") widens it to `width`, toward the
 * left, since it sits at the end of its row; it stays open while it holds text and closes again on
 * leaving it empty. CSS only (`:focus-within`, `:placeholder-shown`), so the field is always the
 * same input: its label, "/" shortcut and Esc keep working. Pass the same words as placeholder and
 * aria-label.
 */
export function expandingSearchSx(width = 280) {
  return {
    ...pageSearchSx,
    flex: '0 0 auto', ml: 'auto', width: 48, maxWidth: '100%',
    transition: EXPAND_TRANSITION,
    '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
    '&:focus-within, &:has(input:not(:placeholder-shown))': { width },
    // A placeholder too long for the open field ends in an ellipsis rather than being cut mid-letter.
    '& input::placeholder': { textOverflow: 'ellipsis' },
    '& input': { textOverflow: 'ellipsis' },
    // Left open with words in it: a faint fill, so it still reads as a field.
    '&:not(:focus-within):has(input:not(:placeholder-shown)) .MuiOutlinedInput-root': { bgcolor: (theme: Theme) => alpha(theme.palette.text.primary, 0.05) },
    // The icon lets clicks through to the field (MUI focuses the input on a click on the field itself).
    '& .MuiInputAdornment-positionStart': { ...pageSearchSx['& .MuiInputAdornment-positionStart'], pointerEvents: 'none', transition: 'margin 240ms' },
    [COLLAPSED]: {
      '& .MuiOutlinedInput-root': { pl: '14px', pr: 0, borderRadius: 999, cursor: 'pointer', bgcolor: 'transparent' },
      '& .MuiOutlinedInput-root:hover': { bgcolor: (theme: Theme) => alpha(theme.palette.text.primary, 0.06) },
      '& .MuiOutlinedInput-root:hover .MuiInputAdornment-positionStart': { color: 'text.primary' },
      '& .MuiInputAdornment-positionStart': { mr: 0, color: 'text.secondary' },
      '& .MuiInputAdornment-positionEnd': { display: 'none' },
      '& input': { px: 0, cursor: 'pointer' },
      '& input::placeholder': { color: 'transparent' },
    },
  } as const
}
