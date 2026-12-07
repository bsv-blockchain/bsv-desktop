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

export function EmptyState({ art, title, body, action, compact = false, headingComponent = 'h3' }: {
  art?: ReactNode
  title: string
  body?: ReactNode
  action?: EmptyStateAction
  /** less vertical room, for an empty state inside a card section */
  compact?: boolean
  /** the heading level that fits where this sits in the page outline */
  headingComponent?: ElementType
}) {
  return (
    <Box sx={{
      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center',
      px: 3, py: compact ? 3 : 5,
      animation: `${fadeIn} 260ms ease-out`,
      '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
    }}>
      {art && <Box sx={{ mb: compact ? 2 : 3 }}>{art}</Box>}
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
    </Box>
  )
}
