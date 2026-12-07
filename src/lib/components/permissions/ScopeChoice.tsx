/**
 * "How long does this apply?" for a permission prompt, after BSV Browser's ScopeChoice
 * (@bsv/expo-wallet-toolbox ui/components/ui/ScopeChoice.tsx): a sunken card of radio rows,
 * split by inset hairlines rather than outlined. The chosen row gets a soft blue fill, semibold
 * text and a filled blue circle with a check; the others an empty circle with a blue rim, so
 * both states read as the same control and the choice never rests on colour alone.
 *
 * A real radio group: one tab stop (the chosen row), arrow keys move the choice, and
 * Space or Enter picks the focused row (WAI-ARIA radio group pattern).
 */
import { useRef, type KeyboardEvent } from 'react'
import { Box, Typography } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { CheckmarkIcon } from '../icons'

export interface ScopeOption<K extends string> { key: K; label: string }

const CIRCLE = 22

export default function ScopeChoice<K extends string> ({ options, value, onChange, labelledBy, disabled = false }: {
  options: ScopeOption<K>[]
  value: K
  onChange: (key: K) => void
  /** id of the text that names the group (the sheet's question) */
  labelledBy?: string
  disabled?: boolean
}) {
  const rows = useRef<(HTMLDivElement | null)[]>([])

  const move = (from: number, step: number) => {
    const next = (from + step + options.length) % options.length
    onChange(options[next].key)
    rows.current[next]?.focus()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>, index: number) => {
    if (disabled) return
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowRight':
        event.preventDefault(); move(index, 1); break
      case 'ArrowUp':
      case 'ArrowLeft':
        event.preventDefault(); move(index, -1); break
      case ' ':
      case 'Enter':
        event.preventDefault(); onChange(options[index].key); break
    }
  }

  return (
    <Box
      role="radiogroup"
      aria-labelledby={labelledBy}
      aria-disabled={disabled || undefined}
      sx={{
        mt: 2.5, mb: 1,
        bgcolor: theme => theme.tokens.surfaceSunken,
        borderRadius: '14px', overflow: 'hidden',
      }}
    >
      {options.map((option, i) => {
        const selected = option.key === value
        return (
          <Box
            key={option.key}
            ref={(el: HTMLDivElement | null) => { rows.current[i] = el }}
            role="radio"
            aria-checked={selected}
            aria-disabled={disabled || undefined}
            tabIndex={selected ? 0 : -1}
            onClick={() => { if (!disabled) onChange(option.key) }}
            onKeyDown={event => onKeyDown(event, i)}
            sx={{
              position: 'relative',
              display: 'flex', alignItems: 'center', gap: 1.5,
              minHeight: 48, px: 2, py: 1,
              cursor: disabled ? 'default' : 'pointer',
              bgcolor: theme => selected ? alpha(theme.palette.info.main, 0.12) : 'transparent',
              // Inset hairline between rows, starting at the row's text edge.
              '&::before': i > 0 ? { content: '""', position: 'absolute', top: 0, left: theme => theme.spacing(2), right: 0, height: '1px', bgcolor: 'divider', pointerEvents: 'none' } : undefined,
              '&:hover': disabled ? undefined : { bgcolor: theme => selected ? alpha(theme.palette.info.main, 0.16) : theme.tokens.fillSecondary },
              // This sheet may render without the app's CssBaseline (the token prompt), so it draws its own ring.
              '&:focus-visible': { outline: theme => `3px solid ${theme.tokens.focusRing}`, outlineOffset: -3 },
            }}
          >
            <Box
              aria-hidden="true"
              sx={{
                width: CIRCLE, height: CIRCLE, borderRadius: '50%', flexShrink: 0,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                // The radio's own rim stays: it is the control, not a container (WCAG 1.4.11).
                border: '1.5px solid', borderColor: 'info.main',
                bgcolor: theme => selected ? theme.palette.info.main : theme.tokens.surfaceRaised,
              }}
            >
              {selected && <CheckmarkIcon sx={{ fontSize: 15, color: theme => theme.palette.getContrastText(theme.palette.info.main) }} />}
            </Box>
            <Typography variant="body2" sx={{ flex: 1, color: 'text.primary', fontWeight: selected ? 600 : 400 }}>
              {option.label}
            </Typography>
          </Box>
        )
      })}
    </Box>
  )
}
