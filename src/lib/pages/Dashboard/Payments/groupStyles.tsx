/**
 * Payments' surfaces, Raycast-settings style: a section's title sits above its group, the group
 * is a filled rounded surface with no border, and rows inside it are split by a hairline inset
 * from the left padding. Secondary buttons are filled-tonal; only the one primary action on a
 * surface is contained.
 */
import React, { type ReactNode } from 'react'
import { Box, Typography } from '@mui/material'
import { alpha, type Theme } from '@mui/material/styles'

export const GROUP_PX = 2.5

/** A group: background.paper on background.default, no border. */
export const group = { borderRadius: 4, bgcolor: 'background.paper', boxShadow: 'none', overflow: 'hidden' } as const

/** A row in a group; every row after the first has an inset hairline above it. */
export const groupRow = {
  px: GROUP_PX, py: 2, position: 'relative',
  '& + &::before': { content: '""', position: 'absolute', top: 0, left: (theme: Theme) => theme.spacing(GROUP_PX), right: 0, height: '1px', bgcolor: 'divider' },
} as const

/** Filled-tonal secondary button (use with variant="text"). */
export const tonal = (theme: Theme) => ({
  bgcolor: alpha(theme.palette.text.primary, 0.06),
  color: 'text.primary',
  '&:hover': { bgcolor: alpha(theme.palette.text.primary, 0.1) },
  '&:active': { bgcolor: alpha(theme.palette.text.primary, 0.12) },
  '&.Mui-disabled': { bgcolor: alpha(theme.palette.text.primary, 0.04) },
})

/** A segmented control (Tabs or a ToggleButtonGroup): a tonal track, the chosen segment raised. */
export const segmented = (theme: Theme) => ({
  p: 0.5, borderRadius: 3, minHeight: 0, bgcolor: alpha(theme.palette.text.primary, 0.06),
  '& .MuiTabs-indicator': { display: 'none' },
  '& .MuiTab-root, & .MuiToggleButton-root': { minHeight: 38, py: 0.75, border: 0, borderRadius: '10px !important', textTransform: 'none', color: 'text.secondary', fontWeight: 500 },
  '& .MuiTab-root:hover, & .MuiToggleButton-root:hover': { bgcolor: alpha(theme.palette.text.primary, 0.04) },
  '& .MuiTab-root.Mui-selected, & .MuiToggleButton-root.Mui-selected': { bgcolor: 'background.paper', color: 'text.primary', fontWeight: 600, boxShadow: `0 1px 2px ${alpha(theme.palette.common.black, theme.palette.mode === 'dark' ? 0.4 : 0.08)}` },
  '& .MuiTab-root.Mui-focusVisible, & .MuiToggleButton-root.Mui-focusVisible': { outline: '2px solid', outlineColor: theme.tokens?.focusRing ?? theme.palette.info.main, outlineOffset: -2 },
})

/** A section's heading, above its group: a small title, an optional line under it, and an action on the right. */
export function SectionHead({ id, title, description, action, marker }: { id: string; title: ReactNode; description?: ReactNode; action?: ReactNode; marker?: string }) {
  return <Box sx={{ px: 1, mb: 1.25 }}>
    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, minHeight: 32 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
        {marker && <Box aria-hidden="true" sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: marker, flexShrink: 0 }} />}
        <Typography id={id} variant="subtitle1" component="h2" sx={{ fontWeight: 600 }}>{title}</Typography>
      </Box>
      {action}
    </Box>
    {description && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>{description}</Typography>}
  </Box>
}


// Pill tabs are shared app-wide.
export { pillTabs, tabCount } from '../../../components/pillTabs'
