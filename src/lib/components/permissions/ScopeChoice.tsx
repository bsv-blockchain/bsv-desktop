/**
 * "How long does this apply?" for a permission prompt, after BSV Browser's ScopeChoice
 * (@bsv/expo-wallet-toolbox ui/components/ui/ScopeChoice.tsx): a sunken card of radio rows,
 * split by inset hairlines rather than outlined. The chosen row gets a soft blue fill, semibold
 * text and a filled blue circle with a check; the others an empty circle with a blue rim, so
 * both states read as the same control and the choice never rests on colour alone.
 *
 * A real radio group: one tab stop (the chosen row), arrow keys move the choice, and
 * Space or Enter picks the focused row (WAI-ARIA radio group pattern).
 *
 * `variant="pills"` is the compact form, for "How long?" under a prompt's details: a small
 * visible label and a wrapping row of pills, the chosen one filled blue with a check (so it
 * never rests on colour alone). Same keyboard and roles.
 *
 * `variant="menu"` is the popup by the tray icon's form: "Allow for" and the current choice as one
 * button ("Always ▾"), which opens a menu of the others (menuitemradio). Saves the popup's height.
 */
import { useContext, useId, useRef, useState, type KeyboardEvent } from 'react'
import { InApprovalPanel } from './ApprovalPanel'
import { Box, ButtonBase, Checkbox, FormControlLabel, Menu, MenuItem, Typography } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'
import { alpha } from '@mui/material/styles'
import { CheckmarkIcon, ChevronDownIcon } from '../icons'

/** `phrase`: the choice as a whole phrase ("Always allow"), for the menu form, which then needs no label */
export interface ScopeOption<K extends string> { key: K; label: string; phrase?: string }

const CIRCLE = 22

/** "All from this site" beside the menu (siteTrust.ts) */
export interface ScopeTrust { checked: boolean; onChange: (on: boolean) => void }

export default function ScopeChoice<K extends string> ({ options, value, onChange, labelledBy, disabled = false, variant = 'rows', label, trust }: {
  options: ScopeOption<K>[]
  value: K
  onChange: (key: K) => void
  /** id of the text that names the group (the sheet's question) */
  labelledBy?: string
  disabled?: boolean
  variant?: 'rows' | 'pills' | 'menu'
  /** a visible name for the group ("How long?"); it then names the group instead of `labelledBy` */
  label?: string
  /** the menu form only: "All from this site" on the same line */
  trust?: ScopeTrust | null
}) {
  const rows = useRef<(HTMLDivElement | null)[]>([])
  const labelId = useId()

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

  if (variant === 'menu') return <ScopeMenu options={options} value={value} onChange={onChange} disabled={disabled} label={label} labelledBy={labelledBy} trust={trust} />

  if (variant === 'pills') {
    return (
      <Box sx={{ mt: 2, mb: 0.5 }}>
        {label && (
          <Typography id={labelId} component="p" variant="caption" sx={{ color: 'text.secondary', fontWeight: 600, mb: 0.75 }}>{label}</Typography>
        )}
        <Box role="radiogroup" aria-labelledby={label ? labelId : labelledBy} aria-disabled={disabled || undefined}
          sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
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
                  display: 'inline-flex', alignItems: 'center', gap: 0.5,
                  minHeight: 32, px: 1.5, borderRadius: 999,
                  cursor: disabled ? 'default' : 'pointer', userSelect: 'none',
                  // The chosen pill is filled in the page's ink (white on dark, black on light), with a
                  // check and semibold text in the page colour (WCAG 1.4.1, 1.4.11).
                  border: '1.5px solid transparent',
                  bgcolor: theme => selected ? theme.palette.text.primary : theme.tokens.fillTertiary,
                  '&:hover': disabled ? undefined : { bgcolor: theme => selected ? theme.palette.text.primary : theme.tokens.fillSecondary },
                  '&:focus-visible': { outline: theme => `3px solid ${theme.tokens.focusRing}`, outlineOffset: 2 },
                  opacity: disabled ? 0.6 : 1,
                }}
              >
                {selected && <CheckmarkIcon aria-hidden="true" sx={{ fontSize: 14, color: 'background.default', ml: -0.25 }} />}
                <Typography component="span" variant="body2" sx={{ color: selected ? 'background.default' : 'text.primary', fontWeight: selected ? 600 : 400, whiteSpace: 'nowrap' }}>
                  {option.label}
                </Typography>
              </Box>
            )
          })}
        </Box>
      </Box>
    )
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

function ScopeMenu<K extends string> ({ options, value, onChange, disabled, label, labelledBy, trust }: {
  options: ScopeOption<K>[]; value: K; onChange: (key: K) => void; disabled: boolean; label?: string; labelledBy?: string; trust?: ScopeTrust | null
}) {
  const { t } = useTranslation()
  const trustHintId = useId()
  // In the popup the duration button takes the row's free width, its chevron at the far end.
  const wide = useContext(InApprovalPanel)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  // In a short window (the tray popup) the menu needs room under its button: a spacer grows the
  // window while it's open, so the menu isn't cut off or squeezed into a scroller.
  const [room, setRoom] = useState(0)
  const open = (button: HTMLElement) => {
    const view = button.ownerDocument.defaultView
    const below = view ? view.innerHeight - button.getBoundingClientRect().bottom : Infinity
    const needed = options.length * 44 + 24
    setRoom(Math.max(0, Math.ceil(needed - below)))
    setAnchor(button)
  }
  const close = () => { setAnchor(null); setRoom(0) }
  const labelId = useId()
  const menuId = useId()
  const current = options.find(option => option.key === value) ?? options[0]
  // Whole phrases ("Always allow ▾") read on their own; otherwise "Allow for" + the choice.
  const phrased = options.every(option => !!option.phrase)
  const text = (option: ScopeOption<K> | undefined) => (phrased ? option?.phrase : option?.label) ?? ''
  if (phrased) label = undefined
  return (
    <Box sx={{ mt: 2, mb: 0.5, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1 }}>
      {label && <Typography id={labelId} component="span" variant="body2" sx={{ color: 'text.secondary', fontWeight: 600 }}>{label}</Typography>}
      <ButtonBase
        onClick={event => open(event.currentTarget)}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={anchor ? true : undefined}
        aria-controls={anchor ? menuId : undefined}
        aria-labelledby={`${label ? labelId : labelledBy ?? ''} ${labelId}-value`.trim()}
        sx={{
          display: 'inline-flex', alignItems: 'center', gap: 0.5, minHeight: 32, pl: 1.5, pr: 1, borderRadius: 999,
          ...(wide ? { flex: 1, minWidth: 0, justifyContent: 'space-between' } : {}),
          // Secondary, like "All from this site" beside it: the filled button is the Allow below.
          bgcolor: theme => theme.tokens.fillTertiary, color: 'text.primary',
          '&:hover': { bgcolor: theme => theme.tokens.fillSecondary },
          '&:focus-visible': { outline: theme => `3px solid ${theme.tokens.focusRing}`, outlineOffset: 2 },
          opacity: disabled ? 0.6 : 1,
        }}
      >
        <Typography id={`${labelId}-value`} component="span" variant="body2" sx={{ fontWeight: 600, whiteSpace: 'nowrap', color: 'inherit' }}>{text(current)}</Typography>
        <ChevronDownIcon aria-hidden="true" sx={{ fontSize: 16 }} />
      </ButtonBase>
      <Menu id={menuId} anchorEl={anchor} open={!!anchor} onClose={close} MenuListProps={{ 'aria-labelledby': label ? labelId : labelledBy, dense: true }}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }} transformOrigin={{ vertical: 'top', horizontal: 'left' }}>
        {options.map(option => {
          const selected = option.key === value
          return (
            <MenuItem key={option.key} role="menuitemradio" aria-checked={selected} selected={selected} autoFocus={selected}
              onClick={() => { onChange(option.key); close() }} sx={{ gap: 1, minHeight: 36, pr: 2 }}>
              <CheckmarkIcon aria-hidden="true" sx={{ fontSize: 16, visibility: selected ? 'visible' : 'hidden' }} />
              {text(option)}
            </MenuItem>
          )
        })}
      </Menu>
      {trust && (
        <>
          <FormControlLabel
            // A pill like the duration button: same height, room on both sides of the label.
            sx={{
              ml: wide ? 0 : 'auto', mr: 0, gap: 0.25, minHeight: 32, pl: 0.5, pr: 1.5, borderRadius: 999,
              bgcolor: theme => theme.tokens.fillTertiary,
              '&:hover': { bgcolor: theme => theme.tokens.fillSecondary },
              '& .MuiFormControlLabel-label': { typography: 'body2', fontWeight: 600, whiteSpace: 'nowrap' },
            }}
            control={<Checkbox size="small" checked={trust.checked} disabled={disabled} onChange={event => trust.onChange(event.target.checked)} inputProps={{ 'aria-describedby': trustHintId }} sx={{ p: 0.5 }} />}
            label={t('prompts_trust_site')}
            title={t('prompts_trust_site_hint')}
          />
          <Box component="span" id={trustHintId} sx={visuallyHidden}>{t('prompts_trust_site_hint')}</Box>
        </>
      )}
      {room > 0 && <Box aria-hidden="true" sx={{ flexBasis: '100%', height: room, mt: -1 }} />}
    </Box>
  )
}
