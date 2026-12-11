/**
 * "This computer talking to itself": a glass laptop with a padlock on its screen, and a small
 * dot circling it on a dashed orbit that starts and ends at the laptop. Used where the app asks
 * to trust its own local certificate (CertTrustSheet).
 *
 * Resting frame (reduced motion): the dot sits on the orbit, top right.
 */
import { Box } from '@mui/material'
import { keyframes } from '@emotion/react'
import { LockClosedOutlineIcon } from '../icons'
import { type ArtProps, ArtStage, Bar, GlassCard, GroundShadow, SoftGlow, useArtInk } from './glass'
import { floatY, loop, SLOW_MS } from './motion'

const W = 240, H = 150
const ORBIT = { cx: W / 2, cy: 66, rx: 92, ry: 40 }

const orbit = keyframes`
  from { offset-distance: 0%; }
  to   { offset-distance: 100%; }
`

export function LocalTrustArt ({ scale }: ArtProps) {
  const c = useArtInk()
  const path = `M ${ORBIT.cx + ORBIT.rx} ${ORBIT.cy} A ${ORBIT.rx} ${ORBIT.ry} 0 1 1 ${ORBIT.cx - ORBIT.rx} ${ORBIT.cy} A ${ORBIT.rx} ${ORBIT.ry} 0 1 1 ${ORBIT.cx + ORBIT.rx} ${ORBIT.cy}`
  return (
    <ArtStage width={W} height={H} scale={scale}>
      <SoftGlow left={30} top={14} width={180} height={110} />
      <GroundShadow left={W / 2 - 46} top={124} width={92} />

      {/* the orbit: out from the computer and back to it */}
      <Box component="svg" aria-hidden viewBox={`0 0 ${W} ${H}`} sx={{ position: 'absolute', inset: 0, width: W, height: H }}>
        <path d={path} fill="none" stroke={c.line} strokeWidth={1.25} strokeDasharray="3 5" strokeLinecap="round" />
      </Box>

      {/* the laptop, with a padlock on its screen */}
      <Box sx={{ position: 'absolute', left: W / 2 - 50, top: 34, ...loop(floatY, { duration: SLOW_MS }) }}>
        <GlassCard width={100} height={66} radius={10} glint glintDelay={900}>
          <Box sx={{ p: '10px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px' }}>
            <Box sx={{ width: 26, height: 26, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: c.ink }}>
              <LockClosedOutlineIcon sx={{ fontSize: 14, color: c.onInk }} />
            </Box>
            <Bar width={48} height={4} soft />
          </Box>
        </GlassCard>
        <Box sx={{ mx: '-7px', mt: '3px', height: 5, borderRadius: '0 0 5px 5px', bgcolor: c.glassFill, border: `0.5px solid ${c.glassRim}` }} />
      </Box>

      {/* the connection, going round and coming home */}
      <Box aria-hidden sx={{ position: 'absolute', left: 0, top: 0, width: 9, height: 9, borderRadius: '50%', bgcolor: c.ink, boxShadow: `0 0 0 3px ${c.lineSoft}`,
        offsetPath: `path("${path}")`, offsetRotate: '0deg', animation: `${orbit} 4.8s linear infinite`,
        '@media (prefers-reduced-motion: reduce)': { animation: 'none', offsetDistance: '12%' } }} />
    </ArtStage>
  )
}
