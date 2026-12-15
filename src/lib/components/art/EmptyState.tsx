/**
 * An empty screen, the way BSV Browser draws one (components/art/EmptyState.tsx): a picture,
 * a line that says which kind of empty this is (nothing yet / nothing matches), and the single
 * most useful thing to do about it. The picture is decoration; the title and body carry the
 * meaning, so the title is a real heading.
 */
import type { ElementType, ReactNode } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import { Box, Button, Typography } from '@mui/material'
import { keyframes } from '@emotion/react'

const fadeIn = keyframes`from { opacity: 0; } to { opacity: 1; }`

export interface EmptyStateAction {
  label: string
  onClick?: () => void
  /** a route to go to instead of onClick */
  to?: string
}

/** The picture height empty states share where they sit side by side (Manage access's tabs). */
export const EMPTY_ART_HEIGHT = 160

export function EmptyState({ art, title, body, action, extra, compact = false, headingComponent = 'h3', artHeight }: {
  art?: ReactNode
  title: string
  body?: ReactNode
  action?: EmptyStateAction
  /** more under the action (a second choice, a quiet link): the caller's own controls */
  extra?: ReactNode
  /** less vertical room, for an empty state inside a card section */
  compact?: boolean
  /** the heading level that fits where this sits in the page outline */
  headingComponent?: ElementType
  /** a fixed height for the picture (centred in it), so empty states side by side (tabs) keep their words in one place */
  artHeight?: number
}) {
  return (
    <Box sx={{
      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center',
      px: 3, py: compact ? 3 : 5,
      animation: `${fadeIn} 260ms ease-out`,
      '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
    }}>
      {art && <Box sx={{ mb: compact ? 2 : 3, ...(artHeight && { height: artHeight, display: 'flex', alignItems: 'center', justifyContent: 'center' }) }}>{art}</Box>}
      <Typography component={headingComponent} variant="h5" sx={{ textWrap: 'balance', maxWidth: '34ch' }}>{title}</Typography>
      {body && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, maxWidth: '44ch', textWrap: 'balance' }}>{body}</Typography>}
      {action && (
        <Button
          {...(action.to ? { component: RouterLink, to: action.to } : { onClick: action.onClick })}
          variant="outlined"
          sx={{ mt: compact ? 2 : 3, borderRadius: 999, px: 2.5 }}
        >
          {action.label}
        </Button>
      )}
      {extra && <Box sx={{ mt: compact ? 2 : 2.5, width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>{extra}</Box>}
    </Box>
  )
}
