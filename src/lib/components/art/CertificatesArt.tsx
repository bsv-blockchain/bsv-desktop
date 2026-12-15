/**
 * Your certificates, with none yet (after BSV Browser's CertifiersArt): a glass certificate
 * card carrying your identity (an avatar and its lines of detail), a certifier's seal being
 * stamped on at its foot, a ring spreading from the stamp, and a check ticking in at the
 * corner once it's sealed. That seal is what registering with a certifier gets you.
 * Resting frame: the certificate sealed and checked, no ring.
 */
import { Box } from '@mui/material'

import { keyframes } from '@emotion/react'
import { type ArtProps, ArtStage, Bar, Center, GlassCard, GroundShadow, SoftGlow, tilt, useArtInk } from './glass'
import { floatY, loop, popIn, SLOW_MS } from './motion'
import { CheckmarkIcon, PersonIcon, RibbonOutlineIcon } from '../icons'

/** the stamp's ring: hidden until the seal lands (popIn's 32%), then spreads and fades */
const stampRing = keyframes`
  0%, 30% { opacity: 0; transform: scale(0.6); }
  32% { opacity: 0.5; transform: scale(0.7); }
  62%, 100% { opacity: 0; transform: scale(1.8); }
`

const SEAL_DELAY = 300

export function CertificatesArt({ scale }: ArtProps = {}) {
  const c = useArtInk()
  return (
    <ArtStage width={250} height={176} scale={scale}>
      <SoftGlow left={48} top={30} width={154} height={112} />
      <GroundShadow left={58} top={152} width={134} />
      <Center>
        <Box sx={{ position: 'relative', ...loop(floatY, { duration: SLOW_MS }) }}>
          <Box sx={tilt({ rx: 14, ry: 14, rz: 2 })}>
            <GlassCard width={156} height={118} glint glintDelay={2400}>
              {/* whose certificate: your avatar and details */}
              <Box sx={{ display: 'flex', alignItems: 'center', gap: '10px', px: '14px', pt: '16px' }}>
                <Box sx={{ width: 32, height: 32, borderRadius: '50%', bgcolor: c.lineSoft, display: 'grid', placeItems: 'center', flexShrink: 0 }}>
                  <PersonIcon sx={{ fontSize: 20, color: c.ink }} />
                </Box>
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <Bar width={70} />
                  <Bar width={46} soft />
                </Box>
              </Box>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: '6px', px: '14px', pt: '14px' }}>
                <Bar width={84} soft />
                <Bar width={62} soft />
              </Box>
              {/* the certifier's seal, stamped on */}
              <Box sx={{ position: 'absolute', right: 14, bottom: 12, width: 34, height: 34, display: 'grid', placeItems: 'center' }}>
                <Box sx={{ position: 'absolute', inset: -2, borderRadius: '50%', border: `1.5px solid ${c.ink}`, opacity: 0, ...loop(stampRing, { delay: SEAL_DELAY }) }} />
                <Box sx={{ width: 34, height: 34, borderRadius: '50%', bgcolor: c.ink, display: 'grid', placeItems: 'center', ...loop(popIn, { delay: SEAL_DELAY }) }}>
                  <RibbonOutlineIcon sx={{ fontSize: 18, color: c.onInk }} />
                </Box>
              </Box>
            </GlassCard>
          </Box>
          {/* sealed: the check ticks in */}
          <Box sx={{ position: 'absolute', right: -10, top: -10, ...loop(popIn, { delay: SEAL_DELAY + 600 }) }}>
            <GlassCard width={28} height={28} radius={14}>
              <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}><CheckmarkIcon sx={{ fontSize: 15, color: c.ink }} /></Box>
            </GlassCard>
          </Box>
        </Box>
      </Center>
    </ArtStage>
  )
}
