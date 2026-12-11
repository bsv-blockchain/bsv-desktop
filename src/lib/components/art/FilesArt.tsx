/**
 * Wallet data files, with none imported yet: a wallet-data file card drops into a glass
 * folder and settles behind its front pocket, then a lock badge pops in on the file
 * (the files are encrypted).
 * Resting frame: the file in the folder with its lock showing.
 */
import { Box } from '@mui/material'

import { type ArtProps, ArtDot, ArtStage, ArtWord, Bar, GlassCard, GroundShadow, SoftGlow, tilt, useArtInk } from './glass'
import { dropIn, EASE_OUT, floatY, loop, popIn, SLOW_MS } from './motion'
import { DocumentTextOutlineIcon, LockClosedOutlineIcon } from '../icons'

const LEFT = 47
const WIDTH = 156

export function FilesArt({ scale }: ArtProps = {}) {
  const c = useArtInk()
  return (
    <ArtStage width={250} height={176} scale={scale}>
      <SoftGlow left={50} top={26} width={150} height={120} />
      <GroundShadow left={LEFT + 8} top={144} width={WIDTH - 16} />
      <Box sx={{ position: 'absolute', inset: 0, ...loop(floatY, { duration: SLOW_MS }) }}>
        {/* the folder's tab and back panel */}
        <Box sx={{ position: 'absolute', left: LEFT, top: 40 }}>
          <GlassCard width={58} height={22} radius={8} />
        </Box>
        <Box sx={{ position: 'absolute', left: LEFT, top: 50 }}>
          <GlassCard width={WIDTH} height={96} />
        </Box>

        {/* the file, dropping in */}
        <Box sx={{ position: 'absolute', left: 89, top: 26, ...loop(dropIn, { easing: EASE_OUT }) }}>
          <GlassCard width={72} height={86} radius={10}>
            <Box sx={{ p: '10px', display: 'flex', flexDirection: 'column', gap: '5px' }}>
              <DocumentTextOutlineIcon sx={{ fontSize: 18, color: c.ink }} />
              <ArtWord size={8} soft>BRC-39</ArtWord>
              <Bar width={40} soft />
              <Bar width={30} soft />
            </Box>
          </GlassCard>
          {/* encrypted */}
          <Box sx={{ position: 'absolute', right: -9, top: -9, ...loop(popIn, { delay: 400, easing: EASE_OUT }) }}>
            <ArtDot icon={LockClosedOutlineIcon} size={24} solid />
          </Box>
        </Box>

        {/* the folder's front pocket */}
        <Box sx={{ position: 'absolute', left: LEFT, top: 86, ...tilt({ rx: 14 }), transformOrigin: 'bottom' }}>
          <GlassCard width={WIDTH} height={60} glint glintDelay={2600}>
            <Box sx={{ height: '100%', display: 'flex', alignItems: 'flex-end', justifyContent: 'center', pb: '12px' }}>
              <Bar width={52} height={4} soft />
            </Box>
          </GlassCard>
        </Box>
      </Box>
    </ArtStage>
  )
}
