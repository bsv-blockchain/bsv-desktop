/**
 * Landscape pictures for the Pay and Get paid tabs: your wallet and a person, joined by a dashed
 * link, a coin travelling along it. Pay: wallet on the left, the coin leaves for the person and a
 * red "−" chip pops in. Get paid: the person on the left, the coin lands in your wallet and a green
 * "+" chip pops in. Both read left to right. They move only on the chosen tab (and never under reduced
 * motion); the other rests on its still frame.
 */
import { Box } from '@mui/material'

import { ArtChip, ArtDot, ArtStage, GlassCard, SoftGlow, useArtInk } from './glass'
import { loop, popIn, travel } from './motion'
import { ArrowDownIcon, ArrowUpIcon, PersonIcon, WalletOutlineIcon } from '../icons'

const W = 220, H = 60
const LINK_LEFT = 74, LINK_WIDTH = 72

function Wallet() {
  const c = useArtInk()
  return <GlassCard width={56} height={42} radius={12}>
    <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}><WalletOutlineIcon sx={{ fontSize: 22, color: c.ink }} /></Box>
  </GlassCard>
}

function Scene({ kind, active }: { kind: 'pay' | 'receive'; active: boolean }) {
  const c = useArtInk()
  const left = kind === 'pay' ? <Wallet /> : <ArtDot icon={PersonIcon} size={38} />
  const right = kind === 'pay' ? <ArtDot icon={PersonIcon} size={38} solid /> : <Wallet />
  return (
    <ArtStage width={W} height={H}>
      <SoftGlow left={40} top={0} width={140} height={60} opacity={0.06} />
      <Box sx={{ position: 'absolute', left: 14, top: 9, display: 'grid', placeItems: 'center', width: 56, height: 42 }}>{left}</Box>
      {/* the link */}
      <Box sx={{ position: 'absolute', left: LINK_LEFT, top: 30, width: LINK_WIDTH, borderTop: `1.5px dashed ${c.line}` }} />
      {/* the coin on its way */}
      <Box sx={{ position: 'absolute', left: LINK_LEFT - 4, top: 24, width: 13, height: 13, borderRadius: '50%', bgcolor: c.ink, boxShadow: `0 2px 6px ${c.shadow}`,
        ...(active ? loop(travel(LINK_WIDTH - 4), { duration: 2600 }) : { opacity: 0 }) }} />
      <Box sx={{ position: 'absolute', left: LINK_LEFT + LINK_WIDTH + 4, top: 9, display: 'grid', placeItems: 'center', width: 56, height: 42 }}>{right}</Box>
      {/* the amount, over the middle of the link, inside the picture so it never pokes out of the tab */}
      <Box sx={{ position: 'absolute', left: LINK_LEFT + LINK_WIDTH / 2, top: 2, transform: 'translateX(-50%)' }}><Box sx={{ ...(active ? loop(popIn, { duration: 2600, delay: 300 }) : {}) }}>
        <ArtChip word={kind === 'pay' ? '−500' : '+500'} icon={kind === 'pay' ? ArrowUpIcon : ArrowDownIcon} height={18} tone={kind === 'pay' ? 'out' : 'in'} />
      </Box></Box>
    </ArtStage>
  )
}

export const PayTabArt = ({ active }: { active: boolean }) => <Scene kind="pay" active={active} />
export const GetPaidTabArt = ({ active }: { active: boolean }) => <Scene kind="receive" active={active} />
