import { alpha, type Theme } from '@mui/material/styles'

/**
 * Pill tabs, one pattern across the app (Apps' Connected / Discover, Payments' Requests / Arrived,
 * Activity's All / Received / Sent / Pending): a soft track, the chosen pill filled and semibold,
 * no outlines. Use on MUI <Tabs>; arrow keys move between tabs as usual.
 *
 * In light mode the chosen pill lifts *lighter* than its track (white, with a hairline shadow), as
 * macOS and iOS segmented controls do; in dark mode it's a brighter tint of the track.
 */
export const pillTabs = (theme: Theme) => ({
  minHeight: 0, p: 0.5, borderRadius: 999, bgcolor: alpha(theme.palette.text.primary, theme.palette.mode === 'light' ? 0.06 : 0.05), alignSelf: 'flex-start',
  // The filled pill is MUI's indicator, so it slides to the tab you pick instead of jumping.
  '& .MuiTabs-indicator': {
    // The track's padding already insets it: the pill fills the tab's full height.
    top: 0, bottom: 'auto', height: '100%', borderRadius: 999, zIndex: 0,
    ...(theme.palette.mode === 'light'
      ? { bgcolor: theme.tokens?.surfaceRaised ?? '#fff', boxShadow: '0 1px 3px rgba(0, 0, 0, 0.12), 0 0 0 0.5px rgba(0, 0, 0, 0.06)' }
      : { bgcolor: alpha(theme.palette.text.primary, 0.1) }),
    transition: 'left 260ms cubic-bezier(0.32, 0.72, 0, 1), width 260ms cubic-bezier(0.32, 0.72, 0, 1)',
    '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
  },
  '& .MuiTabs-flexContainer': { gap: 0.25 },
  '& .MuiTab-root': {
    position: 'relative', zIndex: 1,
    minHeight: 34, minWidth: 0, py: 0.75, px: 2, borderRadius: 999, textTransform: 'none', fontWeight: 500, color: 'text.secondary',
    transition: 'color 150ms',
    // Only the sliding pill is ever filled: hovering another tab just brings its label up.
    '&:hover:not(.Mui-selected)': { color: 'text.primary' },
    '&.Mui-selected': { color: 'text.primary', fontWeight: 600 },
    '&.Mui-focusVisible': { outline: '2px solid', outlineColor: theme.tokens?.focusRing ?? theme.palette.info.main, outlineOffset: -2 },
  },
})

/** A count beside a tab's name. */
export const tabCount = { marginInlineStart: 0.75, px: 0.75, minWidth: 20, borderRadius: 999, typography: 'caption', fontWeight: 600, lineHeight: '20px', textAlign: 'center', fontVariantNumeric: 'tabular-nums', bgcolor: 'action.selected' } as const
