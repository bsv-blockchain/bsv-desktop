/**
 * Pieces the chat illustrations share (MessagesArt, HelloArt, ChatRequestArt, HandshakeArt): a
 * chat bubble drawn as glass (theirs) or solid ink (yours), and three typing dots. Plain
 * elements built on glass.tsx, so they follow light and dark mode like the rest of the art.
 */
import type { ReactNode } from 'react'
import { Box } from '@mui/material'
import { keyframes } from '@emotion/react'

import { GlassCard, useArtInk } from './glass'
import { EASE_IN_OUT, loop } from './motion'

/** a typing dot lifting in turn (rests low and faint) */
const dotLift = keyframes`
  0%, 50%, 100% { opacity: 0.35; transform: translateY(0); }
  25% { opacity: 1; transform: translateY(-3px); }
`

/**
 * A chat bubble. `left` hangs its tail bottom-left (someone else's, glass); `right` hangs it
 * bottom-right (yours). `solid` fills it with ink, for the message you sent.
 */
export function ArtBubble({ width, height, side = 'left', solid = false, glint = false, glintDelay = 0, children }: {
  width: number
  height: number
  side?: 'left' | 'right'
  solid?: boolean
  glint?: boolean
  glintDelay?: number
  children?: ReactNode
}) {
  const c = useArtInk()
  const radius = side === 'left' ? '14px 14px 14px 4px' : '14px 14px 4px 14px'
  if (solid) {
    return <Box sx={{ position: 'relative', width, height, borderRadius: radius, bgcolor: c.ink, boxShadow: `0 10px 22px -8px ${c.shadow}` }}>{children}</Box>
  }
  return <GlassCard width={width} height={height} radius={14} glint={glint} glintDelay={glintDelay} sx={{ borderRadius: radius }}>{children}</GlassCard>
}

/** A skeleton line drawn on a solid ink bubble. */
export function InkBar({ width, height = 5, soft = false }: { width: number; height?: number; soft?: boolean }) {
  const c = useArtInk()
  return <Box sx={{ width, height, borderRadius: `${height / 2}px`, bgcolor: c.onInk, opacity: soft ? 0.35 : 0.7, flexShrink: 0 }} />
}

/** Three dots, "typing…". Holds still under reduced motion. */
export function TypingDots({ solid = false }: { solid?: boolean }) {
  const c = useArtInk()
  return <Box sx={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
    {[0, 1, 2].map(i => <Box key={i} sx={{ width: 5, height: 5, borderRadius: '50%', bgcolor: solid ? c.onInk : c.ink, opacity: 0.55, ...loop(dotLift, { duration: 1400, delay: i * 180, easing: EASE_IN_OUT }) }} />)}
  </Box>
}
