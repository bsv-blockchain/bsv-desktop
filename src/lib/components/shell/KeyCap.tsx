import { Box } from '@mui/material'

/**
 * A key inside a button, Raycast style: drawn in the button's own ink, so it reads on any fill.
 * Decoration only: the button says the same thing with `aria-keyshortcuts`.
 */
export default function KeyCap({ children }: { children: string }) {
  return <Box component="span" aria-hidden="true" sx={{ ml: 1.25, mr: -0.5, minWidth: 22, height: 22, px: 0.5, display: 'inline-grid', placeItems: 'center', borderRadius: '6px', fontSize: 13, fontWeight: 600, lineHeight: 1, whiteSpace: 'nowrap', bgcolor: 'color-mix(in srgb, currentColor 16%, transparent)' }}>{children}</Box>
}
