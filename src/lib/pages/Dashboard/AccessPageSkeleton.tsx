/**
 * The access pages (app, basket, protocol, certificate, counterparty) while their details load:
 * the page header's shapes (back button, icon, title, a line under it) and a list below, drawn
 * where the real content lands so nothing jumps when it arrives.
 */
import { Box } from '@mui/material'
import { SkeletonBlock, SkeletonList, SkeletonRegion } from '../../components/Skeleton'

export default function AccessPageSkeleton({ label, rows = 4 }: { label: string; rows?: number }) {
  return (
    <SkeletonRegion label={label} sx={{ p: 2 }}>
      <Box aria-hidden="true" sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 4 }}>
        <SkeletonBlock width={40} height={40} radius={20} />
        <SkeletonBlock width={56} height={56} radius={14} />
        <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 1.25 }}>
          <SkeletonBlock width="40%" height={24} />
          <SkeletonBlock width="60%" height={12} />
        </Box>
      </Box>
      <Box aria-hidden="true" sx={{ display: 'flex', flexDirection: 'column', gap: 1, mb: 4, maxWidth: '68ch' }}>
        <SkeletonBlock width="90%" height={12} />
        <SkeletonBlock width="70%" height={12} />
      </Box>
      <Box sx={{ bgcolor: 'background.paper', borderRadius: 4, overflow: 'hidden' }}>
        <SkeletonList count={rows} />
      </Box>
    </SkeletonRegion>
  )
}
