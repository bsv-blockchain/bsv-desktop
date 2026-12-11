/**
 * Placeholder shapes drawn in the real layout while content loads, so the screen doesn't jump
 * when it arrives. Ported from BSV Browser's Skeleton (@bsv/expo-wallet-toolbox
 * ui/components/ui/Skeleton.tsx): the same soft 1.4s pulse, held still under reduced motion.
 *
 * The shapes are hidden from screen readers. Wrap a loading region in `<SkeletonRegion label=…>`
 * so it is announced once as busy (role="status", aria-busy) instead.
 */
import type { ReactNode } from 'react'
import { Box, type SxProps, type Theme } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { keyframes } from '@emotion/react'

const pulse = keyframes`
  0%, 100% { opacity: 1; }
  50% { opacity: 0.45; }
`

export function SkeletonBlock({ width = '100%', height = 12, radius = 6, sx }: { width?: number | string; height?: number; radius?: number; sx?: SxProps<Theme> }) {
  return (
    <Box aria-hidden="true" sx={[{
      width, height, borderRadius: `${radius}px`, flexShrink: 0,
      bgcolor: theme => theme.tokens.fill,
      animation: `${pulse} 1400ms cubic-bezier(0.4, 0, 0.6, 1) infinite`,
      '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
    }, ...(Array.isArray(sx) ? sx : [sx])]} />
  )
}

/** A list row in waiting: an icon, a title line and a shorter subtitle line, plus a trailing figure. */
export function SkeletonRow({ trailing = true, icon = true, sx }: { trailing?: boolean; icon?: boolean; sx?: SxProps<Theme> }) {
  return (
    <Box aria-hidden="true" sx={[{ display: 'flex', alignItems: 'center', gap: 1.5, px: 3, py: 2, minHeight: 64 }, ...(Array.isArray(sx) ? sx : [sx])]}>
      {icon && <SkeletonBlock width={36} height={36} radius={18} />}
      <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 1 }}>
        <SkeletonBlock width="62%" height={12} />
        <SkeletonBlock width="38%" height={10} />
      </Box>
      {trailing && <SkeletonBlock width={56} height={12} />}
    </Box>
  )
}

export function SkeletonList({ count = 5, trailing = true, icon = true, divided = true }: { count?: number; trailing?: boolean; icon?: boolean; divided?: boolean }) {
  return (
    <Box aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <SkeletonRow key={i} trailing={trailing} icon={icon} sx={divided && i < count - 1 ? { position: 'relative', '&::after': { content: '""', position: 'absolute', left: 24, right: 0, bottom: 0, height: '1px', bgcolor: 'divider' } } : undefined} />
      ))}
    </Box>
  )
}

/** A card in waiting: an icon tile, a title and two lines of description. */
export function SkeletonCard({ sx }: { sx?: SxProps<Theme> }) {
  return (
    <Box aria-hidden="true" sx={[{ p: 3, borderRadius: 4, bgcolor: 'background.paper', display: 'flex', flexDirection: 'column', gap: 1.5 }, ...(Array.isArray(sx) ? sx : [sx])]}>
      <SkeletonBlock width={44} height={44} radius={12} />
      <SkeletonBlock width="55%" height={14} />
      <SkeletonBlock width="90%" height={10} />
      <SkeletonBlock width="70%" height={10} />
    </Box>
  )
}

/**
 * A loading region: announced once as busy with `label` ("Loading activity"), its skeleton
 * shapes hidden from assistive tech.
 */
export function SkeletonRegion({ label, children, sx }: { label: string; children: ReactNode; sx?: SxProps<Theme> }) {
  return (
    <Box role="status" aria-busy="true" sx={sx}>
      <Box component="span" sx={visuallyHidden}>{label}</Box>
      {children}
    </Box>
  )
}

/**
 * A page on its way (its code still loading): the shape every page shares, a title and its line,
 * then a card and a list, at the page's 880px width. Better than a spinner in the middle of nothing.
 */
export function PageSkeleton({ label }: { label: string }) {
  return (
    <SkeletonRegion label={label} sx={{ maxWidth: 880 }}>
      <SkeletonBlock width={220} height={40} radius={10} />
      <SkeletonBlock width={340} height={14} sx={{ mt: 2, mb: 4 }} />
      <Box aria-hidden="true" sx={{ borderRadius: 4, bgcolor: 'background.paper', p: 3, mb: 3, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        <SkeletonBlock width="35%" height={14} />
        <SkeletonBlock width="60%" height={34} radius={8} />
        <SkeletonBlock width="25%" height={10} />
      </Box>
      <Box aria-hidden="true" sx={{ borderRadius: 4, bgcolor: 'background.paper', overflow: 'hidden' }}><SkeletonList count={4} /></Box>
    </SkeletonRegion>
  )
}
