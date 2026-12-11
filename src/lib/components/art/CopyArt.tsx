/**
 * Copy to phone, in pictures: a glass laptop on the left, a glass phone on the right, a dashed
 * line between them. One family, five moments:
 *
 * - intro: a wallet chip lifts off the laptop, crosses, and the phone gets a check (Your devices,
 *   nothing copied yet).
 * - searching: rings spread from the laptop, the phone floats waiting (the code is up).
 * - copying: record chips stream across one after another (the copy is running).
 * - done: both rest; the phone wears a solid check.
 * - offline: the line has a gap with a slashed dot; a file card waits under the laptop, the other
 *   way across (they couldn't reach each other).
 *
 * Resting frames (reduced motion): intro and copying show one chip midway, searching a single
 * faint ring, done and offline as drawn.
 */
import { Box } from '@mui/material'

import { type ArtProps, ArtStage, Bar, Center, GlassCard, GroundShadow, SoftGlow, useArtInk } from './glass'
import { chipConfirm, fadeHint, floatY, loop, LOOP_MS, ripple, SLOW_MS, travel } from './motion'
import { CheckmarkIcon, CloseIcon, DocumentTextOutlineIcon, LaptopOutlineIcon, PhonePortraitOutlineIcon, WalletOutlineIcon } from '../icons'

export type CopyArtMode = 'intro' | 'searching' | 'copying' | 'done' | 'offline'

const W = 280, H = 176
const LAPTOP = { left: 22, top: 44, width: 116, height: 76 }
const PHONE = { left: 206, top: 34, width: 52, height: 92 }
/** where the line runs, and how far a chip travels along it */
const LINE = { left: LAPTOP.left + LAPTOP.width + 6, top: 84, width: PHONE.left - (LAPTOP.left + LAPTOP.width) - 12 }
const cross = travel(LINE.width - 22)
const crossBack = travel(-(LINE.width - 22))

/** `reverse`: the phone sends (Copy from phone): chips cross to the laptop, which gets the check. */
export function CopyArt({ mode = 'intro', scale, reverse = false }: ArtProps & { mode?: CopyArtMode, reverse?: boolean }) {
  const c = useArtInk()
  const chip = (delay: number, Icon = WalletOutlineIcon, width = 30) => (
    <Box key={delay} sx={{ position: 'absolute', left: reverse ? LINE.left + LINE.width - 26 : LINE.left - 4, top: LINE.top - 12, opacity: 0, ...loop(reverse ? crossBack : cross, { duration: LOOP_MS, delay }),
      '@media (prefers-reduced-motion: reduce)': { animation: 'none', opacity: delay === 0 ? 1 : 0, transform: `translateX(${(reverse ? -1 : 1) * (LINE.width - 22) / 2}px)` } }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width, height: 24, borderRadius: 12, bgcolor: c.ink, boxShadow: `0 6px 14px -4px ${c.shadow}` }}>
        <Icon sx={{ fontSize: 13, color: c.onInk }} />
      </Box>
    </Box>
  )

  const arrived = mode === 'intro' || mode === 'copying' || mode === 'done'
  const check = (
    <Box sx={{ position: 'absolute', right: -9, top: -9, width: 22, height: 22, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: c.ink, boxShadow: `0 4px 10px -3px ${c.shadow}`,
      ...(mode === 'done' ? {} : loop(chipConfirm, { duration: LOOP_MS, delay: mode === 'copying' ? 3600 : 0 })),
      '@media (prefers-reduced-motion: reduce)': { animation: 'none', opacity: mode === 'done' ? 1 : 0 } }}>
      <CheckmarkIcon sx={{ fontSize: 13, color: c.onInk }} />
    </Box>
  )

  return (
    <ArtStage width={W} height={H} scale={scale}>
      <SoftGlow left={20} top={20} width={240} height={120} />
      <GroundShadow left={LAPTOP.left + 8} top={LAPTOP.top + LAPTOP.height + 10} width={LAPTOP.width - 16} />
      <GroundShadow left={PHONE.left - 2} top={PHONE.top + PHONE.height + 6} width={PHONE.width + 4} />

      {/* the laptop: a screen with a few lines, a base under it */}
      <Box sx={{ position: 'absolute', left: LAPTOP.left, top: LAPTOP.top, ...loop(floatY, { duration: SLOW_MS }) }}>
        <GlassCard width={LAPTOP.width} height={LAPTOP.height} radius={10} glint={mode === 'intro' || mode === 'done'} glintDelay={1200}>
          <Box sx={{ p: '12px', display: 'flex', flexDirection: 'column', gap: '7px' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Box sx={{ width: 18, height: 18, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: c.ink }}>
                <LaptopOutlineIcon sx={{ fontSize: 11, color: c.onInk }} />
              </Box>
              <Bar width={44} height={5} />
            </Box>
            <Bar width={72} height={5} soft />
            <Bar width={58} height={5} soft />
          </Box>
        </GlassCard>
        <Box sx={{ mx: '-8px', mt: '3px', height: 6, borderRadius: '0 0 6px 6px', bgcolor: c.glassFill, border: `0.5px solid ${c.glassRim}` }} />
        {reverse && arrived && check}
        {/* searching: rings spread from the laptop's corner */}
        {mode === 'searching' && [0, 1200, 2400].map(delay => (
          <Box key={delay} aria-hidden sx={{ position: 'absolute', right: -26, top: LINE.top - LAPTOP.top - 26, width: 52, height: 52, borderRadius: '50%', border: `1.5px solid ${c.ink}`, opacity: 0,
            ...loop(ripple, { duration: 3600, delay, easing: 'ease-out' }),
            '@media (prefers-reduced-motion: reduce)': { animation: 'none', opacity: delay === 0 ? 0.2 : 0 } }} />
        ))}
      </Box>

      {/* the way across (broken when they can't reach each other) */}
      {mode === 'offline'
        ? <>
            <Box sx={{ position: 'absolute', left: LINE.left, top: LINE.top, width: LINE.width / 2 - 14, borderTop: `1.5px dashed ${c.line}` }} />
            <Box sx={{ position: 'absolute', left: LINE.left + LINE.width / 2 + 14, top: LINE.top, width: LINE.width / 2 - 14, borderTop: `1.5px dashed ${c.line}` }} />
            <Box sx={{ position: 'absolute', left: LINE.left + LINE.width / 2 - 11, top: LINE.top - 11, width: 22, height: 22, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: c.lineSoft, ...loop(fadeHint, { duration: SLOW_MS }) }}>
              <CloseIcon sx={{ fontSize: 12, color: c.ink, opacity: 0.7 }} />
            </Box>
            {/* the other way across: a file */}
            <Box sx={{ position: 'absolute', left: LAPTOP.left + LAPTOP.width - 22, top: LAPTOP.top + LAPTOP.height + 4, ...loop(floatY, { duration: SLOW_MS, delay: 800 }) }}>
              <GlassCard width={34} height={42} radius={8} sx={{ bgcolor: c.glassOpaque }}>
                <Center><DocumentTextOutlineIcon sx={{ fontSize: 16, color: c.ink, opacity: 0.8 }} /></Center>
              </GlassCard>
            </Box>
          </>
        : <Box sx={{ position: 'absolute', left: LINE.left, top: LINE.top, width: LINE.width, borderTop: `1.5px dashed ${c.line}` }} />}

      {/* what crosses */}
      {mode === 'intro' && chip(0)}
      {mode === 'copying' && [0, 1200, 2400, 3600].map((delay, i) => chip(delay, i === 0 ? WalletOutlineIcon : DocumentTextOutlineIcon, i === 0 ? 30 : 26))}

      {/* the phone, and its check once something has arrived */}
      <Box sx={{ position: 'absolute', left: PHONE.left, top: PHONE.top, ...loop(floatY, { duration: SLOW_MS, delay: 600 }) }}>
        <Box sx={{ position: 'relative' }}>
          <GlassCard width={PHONE.width} height={PHONE.height} radius={12}>
            <Box sx={{ pt: '12px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '7px' }}>
              <Box sx={{ width: 18, height: 18, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: c.ink }}>
                <PhonePortraitOutlineIcon sx={{ fontSize: 11, color: c.onInk }} />
              </Box>
              <Bar width={30} height={4} />
              <Bar width={24} height={4} soft />
              <Bar width={28} height={4} soft />
            </Box>
          </GlassCard>
          {!reverse && arrived && check}
        </Box>
      </Box>
    </ArtStage>
  )
}
