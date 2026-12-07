/**
 * Keyboard hints, after Raycast: shortcuts shown beside the actions they run.
 *
 * Hints are visual only. Controls carry `aria-keyshortcuts` instead, so the hint is never part
 * of a control's accessible name ("Payments", not "Payments Command 2") (WCAG 2.5.3, 4.1.2).
 */
import { cloneElement, type ReactElement, type ReactNode } from 'react'
import { Box, Tooltip, type SxProps, type Theme, type TooltipProps } from '@mui/material'
import { ariaKeyShortcuts, formatShortcut, isMacPlatform } from './shortcuts'

export function Kbd({ children, sx }: { children: ReactNode; sx?: SxProps<Theme> }) {
  return (
    <Box component="kbd" sx={[{
      minWidth: 24, height: 22, px: 0.75, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
      fontFamily: 'inherit', typography: 'caption', fontWeight: 600, lineHeight: 1, color: 'text.secondary',
      bgcolor: theme => theme.tokens.fill, borderRadius: 1.5,
    }, ...(Array.isArray(sx) ? sx : [sx])]}>{children}</Box>
  )
}

/** A shortcut as kbd chips ('mod+2' → ⌘ 2), hidden from assistive tech. */
export function ShortcutKeys({ shortcut, sx }: { shortcut: string; sx?: SxProps<Theme> }) {
  const mac = isMacPlatform()
  return (
    <Box component="span" aria-hidden="true" sx={[{ display: 'inline-flex', gap: 0.5, flexShrink: 0 }, ...(Array.isArray(sx) ? sx : [sx])]}>
      {formatShortcut(shortcut, mac).map((key, index) => <Kbd key={index}>{key}</Kbd>)}
    </Box>
  )
}

/**
 * A tooltip reading "<label> <keys>" on hover and focus. The child keeps its own accessible name
 * (MUI would otherwise name it from the tooltip) and gets `aria-keyshortcuts`.
 */
/**
 * A control's keyboard shortcut on hover. Buttons that show their own words get only the keys;
 * icon-only buttons pass `label` too, as it's their only visible name.
 */
export function ShortcutTooltip({ label, shortcut, placement = 'bottom', children }: { label?: ReactNode; shortcut: string; placement?: TooltipProps['placement']; children: ReactElement }) {
  const mac = isMacPlatform()
  const child = cloneElement(children, {
    'aria-keyshortcuts': ariaKeyShortcuts(shortcut, mac),
    'aria-label': children.props['aria-label'],
    'aria-labelledby': children.props['aria-labelledby'],
  })
  return (
    <Tooltip
      placement={placement}
      title={<Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 1 }}>{label ?? null}<ShortcutKeys shortcut={shortcut} sx={{ '& kbd': { color: 'inherit', bgcolor: 'transparent', borderColor: 'currentColor', opacity: 0.85 } }} /></Box>}
    >{child}</Tooltip>
  )
}
