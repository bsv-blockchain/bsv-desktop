/**
 * What the app does, in one loop, told as the four beats of a real request:
 *
 *   1. In a browser window a BSV app is open; the pointer presses its button ("Pay 500 sats").
 *   2. The request travels along a path to this wallet, docked at the window's corner as a solid
 *      app tile, which wakes and opens a small approval card: the app, what it asks, Deny/Approve.
 *   3. The pointer moves over and presses Approve: you decide. The card closes, the wallet's lock
 *      becomes a check.
 *   4. The answer travels back and the app's button reads "Paid".
 *
 * Each loop opens a different app (a shop, a game, a chat), so it also says "any app".
 *
 * Reduced motion: everything holds on the resting frame, the shop with its payment done and the
 * wallet showing its check, which tells the same story in one picture.
 */
import { Box } from '@mui/material'
import { keyframes } from '@emotion/react'

import { type ArtProps, ArtStage, ArtWord, Bar, GlassCard, GroundShadow, SoftGlow, useArtInk } from './glass'
import { EASE_IN_OUT, EASE_OUT, loop } from './motion'
import {
  BagOutlineIcon, ChatbubbleOutlineIcon, CheckmarkIcon, GameControllerOutlineIcon, LockClosedOutlineIcon, WalletOutlineIcon,
} from '../icons'

/** one request, start to finish */
const CYCLE = 8400
const APPS = [
  { domain: 'market.app', icon: BagOutlineIcon, action: 'Pay 500 sats', ask: 'Pay 500 sats', done: 'Paid' },
  { domain: 'arcade.app', icon: GameControllerOutlineIcon, action: 'Unlock level', ask: 'Pay 100 sats', done: 'Unlocked' },
  { domain: 'chat.app', icon: ChatbubbleOutlineIcon, action: 'Sign in', ask: 'Sign you in', done: 'Signed in' },
]

const W = 440, H = 272
const BROWSER = { left: 10, top: 30, width: 320, height: 206 }
const WALLET = { left: 318, top: 148, size: 82 }
const BUTTON = { left: BROWSER.left + 22, top: BROWSER.top + 156, height: 30 }
/** the approval card, floating above the wallet */
const CARD = { left: 262, top: 30, width: 164, height: 92 }
/** where the pointer rests on the app's button, and how far it then travels to Approve */
const POINTER = { left: BUTTON.left + 70, top: BUTTON.top + 14 }
const TO_APPROVE = { x: CARD.left + CARD.width - 40 - POINTER.left, y: CARD.top + CARD.height - 20 - POINTER.top }
/** low and gentle, from the button to the wallet's side, clear of the card */
const PATH = `M ${BUTTON.left + 112} ${BUTTON.top + 15} C ${BUTTON.left + 170} ${BUTTON.top - 26}, ${WALLET.left - 50} ${WALLET.top + 70}, ${WALLET.left + 4} ${WALLET.top + WALLET.size / 2}`

/** each app's turn: shown for a third of the round, crossfading into the next */
const appTurn = keyframes`
  0%, 31% { opacity: 1; }
  33.3%, 97.7% { opacity: 0; }
  100% { opacity: 1; }
`
const pointer = keyframes`
  0%, 4% { opacity: 0; transform: translate(60px, -50px) scale(1); }
  8% { opacity: 1; transform: translate(60px, -50px) scale(1); }
  17% { transform: translate(0, 0) scale(1); }
  19% { transform: translate(0, 0) scale(0.82); }
  21% { transform: translate(0, 0) scale(1); }
  36% { transform: translate(0, 0) scale(1); }
  47% { transform: translate(${TO_APPROVE.x}px, ${TO_APPROVE.y}px) scale(1); }
  49% { transform: translate(${TO_APPROVE.x}px, ${TO_APPROVE.y}px) scale(0.82); }
  51% { opacity: 1; transform: translate(${TO_APPROVE.x}px, ${TO_APPROVE.y}px) scale(1); }
  58%, 100% { opacity: 0; transform: translate(${TO_APPROVE.x}px, ${TO_APPROVE.y}px) scale(1); }
`
const actionShow = keyframes`
  0%, 18% { opacity: 1; transform: scale(1); }
  19.5% { transform: scale(0.94); }
  22%, 74% { opacity: 1; transform: scale(1); }
  78%, 95% { opacity: 0; transform: scale(0.96); }
  100% { opacity: 1; }
`
const doneShow = keyframes`
  0%, 75% { opacity: 0; transform: scale(0.9); }
  80%, 94% { opacity: 1; transform: scale(1); }
  98%, 100% { opacity: 0; transform: scale(1); }
`
const goOut = keyframes`
  0%, 21% { offset-distance: 0%; opacity: 0; }
  23% { opacity: 1; }
  33% { offset-distance: 100%; opacity: 1; }
  35%, 100% { offset-distance: 100%; opacity: 0; }
`
const comeBack = keyframes`
  0%, 56% { offset-distance: 100%; opacity: 0; }
  58% { opacity: 1; }
  71% { offset-distance: 0%; opacity: 1; }
  74%, 100% { offset-distance: 0%; opacity: 0; }
`
const pathLight = keyframes`
  0%, 20% { opacity: 0.35; }
  26%, 70% { opacity: 1; }
  78%, 100% { opacity: 0.35; }
`
const walletWake = keyframes`
  0%, 33% { transform: scale(1); }
  36% { transform: scale(1.07); }
  40%, 52% { transform: scale(1); }
  55% { transform: scale(1.05); }
  59%, 100% { transform: scale(1); }
`
const cardShow = keyframes`
  0%, 35% { opacity: 0; transform: translateY(10px) scale(0.92); }
  39%, 51% { opacity: 1; transform: translateY(0) scale(1); }
  55%, 100% { opacity: 0; transform: translateY(-4px) scale(0.97); }
`
const approvePress = keyframes`
  0%, 48% { transform: scale(1); }
  49.5% { transform: scale(0.9); }
  51%, 100% { transform: scale(1); }
`
const lockShow = keyframes`
  0%, 52% { opacity: 1; transform: scale(1); }
  55%, 95% { opacity: 0; transform: scale(0.5); }
  100% { opacity: 1; transform: scale(1); }
`
const checkShow = keyframes`
  0%, 53% { opacity: 0; transform: scale(0.5); }
  58%, 93% { opacity: 1; transform: scale(1); }
  97%, 100% { opacity: 0; transform: scale(0.5); }
`

export function BrowserSignArt({ scale }: ArtProps = {}) {
  const c = useArtInk()
  const beat = (name: ReturnType<typeof keyframes>, easing = EASE_IN_OUT) => loop(name, { duration: CYCLE, easing })
  const turn = (index: number) => loop(appTurn, { duration: CYCLE * APPS.length, delay: index === 0 ? 0 : -(APPS.length - index) * CYCLE, easing: 'linear' })
  const dot = { position: 'absolute', left: 0, top: 0, width: 10, height: 10, borderRadius: '50%', bgcolor: c.ink, boxShadow: `0 0 0 4px ${c.lineSoft}, 0 0 14px 2px ${c.line}`, offsetPath: `path('${PATH}')`, offsetRotate: '0deg', opacity: 0 } as const
  // The wallet as an app tile: solid, the app icon's black whatever the theme, so it reads as "this app".
  const tileFill = 'linear-gradient(160deg, #2a2a2a 0%, #0d0d0d 100%)'

  return (
    <ArtStage width={W} height={H} scale={scale}>
      <SoftGlow left={BROWSER.left + 40} top={BROWSER.top + 20} width={BROWSER.width + 60} height={BROWSER.height - 20} />
      <GroundShadow left={BROWSER.left + 40} top={BROWSER.top + BROWSER.height - 6} width={BROWSER.width - 20} />

      {/* the browser */}
      <Box sx={{ position: 'absolute', left: BROWSER.left, top: BROWSER.top }}>
        <GlassCard width={BROWSER.width} height={BROWSER.height} radius={14}>
          <Box sx={{ position: 'absolute', left: 0, right: 0, top: 0, height: 30, display: 'flex', alignItems: 'center', gap: '5px', px: '12px', borderBottom: `0.5px solid ${c.glassRim}` }}>
            {[0, 1, 2].map(i => <Box key={i} sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: c.line }} />)}
            <Box sx={{ position: 'relative', mx: 'auto', width: 146, height: 18, borderRadius: '9px', bgcolor: c.lineSoft }}>
              {APPS.map((app, i) => <Box key={app.domain} sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', opacity: i === 0 ? 1 : 0, ...turn(i) }}>
                <ArtWord size={9.5} soft>{app.domain}</ArtWord>
              </Box>)}
            </Box>
            <Box sx={{ width: 31 }} />
          </Box>
          {APPS.map((app, i) => {
            const Icon = app.icon
            return <Box key={app.domain} sx={{ position: 'absolute', left: 22, right: 22, top: 46, opacity: i === 0 ? 1 : 0, ...turn(i) }}>
              <Box sx={{ display: 'flex', gap: '14px', alignItems: 'center' }}>
                <Box sx={{ width: 60, height: 60, borderRadius: '14px', display: 'grid', placeItems: 'center', bgcolor: c.lineSoft }}>
                  <Icon sx={{ fontSize: 28, color: c.ink, opacity: 0.7 }} />
                </Box>
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                  <Bar width={110} height={8} />
                  <Bar width={160} soft />
                  <Bar width={130} soft />
                </Box>
              </Box>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: '7px', mt: '16px' }}>
                <Bar width={236} soft />
                <Bar width={180} soft />
              </Box>
            </Box>
          })}
        </GlassCard>
      </Box>

      {/* the app's button: its action, then what came of it */}
      {APPS.map((app, i) => <Box key={app.domain} sx={{ position: 'absolute', left: BUTTON.left, top: BUTTON.top, opacity: i === 0 ? 1 : 0, ...turn(i) }}>
        <Box sx={{ position: 'relative', height: BUTTON.height }}>
          <Box sx={{ display: 'inline-flex', alignItems: 'center', height: BUTTON.height, px: '14px', borderRadius: `${BUTTON.height / 2}px`, bgcolor: c.line, opacity: 0, transformOrigin: 'left center', whiteSpace: 'nowrap', ...beat(actionShow) }}>
            <ArtWord size={11}>{app.action}</ArtWord>
          </Box>
          <Box sx={{ position: 'absolute', left: 0, top: 0, display: 'inline-flex', alignItems: 'center', gap: '5px', height: BUTTON.height, px: '14px', borderRadius: `${BUTTON.height / 2}px`, bgcolor: c.ink, whiteSpace: 'nowrap', transformOrigin: 'left center', ...beat(doneShow, EASE_OUT) }}>
            <CheckmarkIcon sx={{ fontSize: 13, color: c.onInk }} />
            <ArtWord size={11} color={c.onInk}>{app.done}</ArtWord>
          </Box>
        </Box>
      </Box>)}

      {/* the way to the wallet, and the request and answer travelling it */}
      <Box component="svg" width={W} height={H} viewBox={`0 0 ${W} ${H}`} sx={{ position: 'absolute', inset: 0, overflow: 'visible', ...beat(pathLight) }}>
        <path d={PATH} fill="none" stroke={c.line} strokeWidth={1.5} strokeDasharray="3 5" strokeLinecap="round" />
      </Box>
      <Box sx={{ ...dot, ...beat(goOut) }} />
      <Box sx={{ ...dot, ...beat(comeBack) }} />

      {/* this wallet: a solid app tile docked at the window's corner */}
      <Box sx={{ position: 'absolute', left: WALLET.left, top: WALLET.top, ...beat(walletWake) }}>
        <Box sx={{ position: 'relative', width: WALLET.size, height: WALLET.size, borderRadius: '22px', background: tileFill, display: 'grid', placeItems: 'center',
          boxShadow: `inset 0 0 0 0.5px rgba(255,255,255,0.14), inset 0 1px 0 rgba(255,255,255,0.10), 0 14px 30px -10px rgba(0,0,0,${c.isDark ? 0.7 : 0.35})` }}>
          <WalletOutlineIcon sx={{ fontSize: 38, color: '#fff' }} />
          <Box sx={{ position: 'absolute', right: -9, top: -9, width: 30, height: 30, borderRadius: '50%', bgcolor: '#fff', boxShadow: `0 0 0 3px ${c.glassOpaque}, 0 6px 14px -4px ${c.shadow}` }}>
            <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', opacity: 0, ...beat(lockShow) }}><LockClosedOutlineIcon sx={{ fontSize: 15, color: '#111' }} /></Box>
            <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', ...beat(checkShow, EASE_OUT) }}><CheckmarkIcon sx={{ fontSize: 16, color: '#111' }} /></Box>
          </Box>
        </Box>
      </Box>

      {/* the wallet asks: which app, what for, and you choose */}
      <Box sx={{ position: 'absolute', left: CARD.left, top: CARD.top, width: CARD.width, height: CARD.height, borderRadius: '14px', bgcolor: c.glassOpaque,
        boxShadow: `inset 0 0 0 0.5px ${c.glassRim}, 0 18px 36px -12px ${c.shadow}`, transformOrigin: '70% 100%', opacity: 0, ...beat(cardShow, EASE_OUT) }}>
        <Box sx={{ position: 'relative', height: 40, mx: '12px', mt: '10px' }}>
          {APPS.map((app, i) => <Box key={app.domain} sx={{ position: 'absolute', inset: 0, opacity: i === 0 ? 1 : 0, ...turn(i) }}>
            <ArtWord size={9} soft>{app.domain} asks to</ArtWord>
            <ArtWord size={13} weight={700} sx={{ mt: '2px' }}>{app.ask}</ArtWord>
          </Box>)}
        </Box>
        <Box sx={{ display: 'flex', gap: '6px', px: '12px', mt: '4px' }}>
          <Box sx={{ flex: 1, height: 24, borderRadius: '12px', bgcolor: c.lineSoft, display: 'grid', placeItems: 'center' }}><ArtWord size={10} soft>Deny</ArtWord></Box>
          <Box sx={{ flex: 1, height: 24, borderRadius: '12px', bgcolor: c.ink, display: 'grid', placeItems: 'center', ...beat(approvePress) }}><ArtWord size={10} color={c.onInk}>Approve</ArtWord></Box>
        </Box>
      </Box>

      {/* the pointer: presses the app's button, then Approve */}
      <Box sx={{ position: 'absolute', left: POINTER.left, top: POINTER.top, opacity: 0, ...beat(pointer) }}>
        <svg width="16" height="20" viewBox="0 0 16 20"><path d="M1 1 L1 16 L5 12.5 L8 19 L10.5 18 L7.6 11.6 L13 11.4 Z" fill={c.ink} stroke={c.glassOpaque} strokeWidth="1.2" strokeLinejoin="round" /></svg>
      </Box>
    </ArtStage>
  )
}
