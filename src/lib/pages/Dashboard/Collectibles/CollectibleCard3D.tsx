/**
 * A collectible as a physical card, for the detail sheet's 3D view (ported from the advent
 * calendar's artwork card, in the app's own neutral look). Drag to turn it (it keeps a little
 * momentum, then drifts back to a gentle sway, never resting edge-on); Flip, or a double-click,
 * turns it over. The front is the picture in a white (dark: graphite) frame with its name and
 * collection on a plate (sized to their length) and the date it was issued, handwritten in the
 * corner; the back gives the collection, name and number, the traits (large tiles for a few,
 * smaller tiles for more, a list for many) and, handwritten, when it came into this wallet.
 * A soft sheen and glare follow the angle it catches the light at.
 *
 * The card is a picture for assistive tech (its name); everything on its back is also in the
 * sheet's own lists, so nothing is lost by not reading it. Reduced motion: no sway or momentum,
 * and Flip turns it straight over; dragging still turns it, because you're the one moving it.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from 'react'
import { Box, Typography } from '@mui/material'
import { alpha, useTheme } from '@mui/material/styles'
import { useTranslation } from 'react-i18next'
import type { Chain } from '../../../utils/woc'
import '@fontsource/caveat/600.css'
import CollectibleImage from './CollectibleImage'
import { useIssuedAt } from './issuedAt'
import { frequency, rarestFirst } from './twetch'
import { displayName, splitTraits, traitLabel, traitSize, type Collectible } from './collectiblesModel'

/** layers stacked between the faces, so the card shows an edge when it turns */
const EDGE_LAYERS = Array.from({ length: 7 }, (_, i) => (i - 3) * 0.7)
const FACE_Z = 2.4
/**
 * How the back lays out its traits, by how many there are:
 * - up to 4: large tiles, two across, that share the free height;
 * - up to 8: smaller tiles, two across;
 * - more: a compact list of rows, the first 10, then "+N more".
 */
type TraitLayout = 'tiles' | 'compact' | 'list'
export function traitLayout(count: number): { layout: TraitLayout; shown: number } {
  if (count <= 4) return { layout: 'tiles', shown: count }
  if (count <= 8) return { layout: 'compact', shown: count }
  return { layout: 'list', shown: 10 }
}

/**
 * A font size for text on the card, in container units (a share of the card's width), that
 * shrinks as the text gets longer: `max` up to `full` characters, then `step` less for each
 * one more, never below `min`. So a short name fills the plate and a long one still fits.
 */
export function fitSize(length: number, { max, min, full, step }: { max: number; min: number; full: number; step: number }): string {
  return `${Math.max(min, Math.min(max, max - (length - full) * step)).toFixed(2)}cqi`
}
const TITLE_FIT = { max: 7.2, min: 4.6, full: 12, step: 0.1 }
const SUBTITLE_FIT = { max: 4.5, min: 3.4, full: 22, step: 0.045 }

/** A trait's value on the back, by the same rule as the sheet's tiles (traitSize), in card units. */
function backValueSx(value: string, large: boolean) {
  const size = traitSize(value)
  if (size === 'big') return { fontSize: large ? '10.5cqi' : '8cqi', fontWeight: 300, lineHeight: 1.05, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }
  if (size === 'medium') return { fontSize: large ? '6.8cqi' : '5.4cqi', fontWeight: 400, lineHeight: 1.15 }
  return { fontSize: fitSize(value.length, large ? { max: 4.8, min: 3.6, full: 9, step: 0.1 } : { max: 4.2, min: 3.3, full: 10, step: 0.08 }), fontWeight: 600, lineHeight: 1.2 }
}

export interface CardHandle { flip: () => void }

const CollectibleCard3D = forwardRef<CardHandle, {
  item: Collectible
  chain: Chain
  /** when this wallet got it (ms), if known */
  receivedAt?: number
}>(function CollectibleCard3D({ item, chain, receivedAt }, handle) {
  const { t, i18n } = useTranslation()
  const theme = useTheme()
  const dark = theme.palette.mode === 'dark'
  const stage = useRef<HTMLDivElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const motion = useRef({ rx: -8, ry: -18, vx: 0, vy: 0, flipTarget: 0, flipOffset: 0, dragging: false, back: false, lastX: 0, lastY: 0, idleSince: 0 })
  const reduced = useRef(false)

  const flip = useCallback(() => {
    const m = motion.current
    m.flipTarget += 180
    if (reduced.current) m.flipOffset = m.flipTarget
  }, [])
  useImperativeHandle(handle, () => ({ flip }), [flip])

  // A new item starts face up, at the resting angle.
  useEffect(() => {
    Object.assign(motion.current, { rx: -8, ry: -18, vx: 0, vy: 0, flipTarget: 0, flipOffset: 0 })
  }, [item.outpoint])

  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    reduced.current = !!query?.matches
    const changed = () => { reduced.current = !!query?.matches }
    query?.addEventListener?.('change', changed)
    let raf = 0
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)
      const m = motion.current
      if (!m.dragging) {
        m.ry += m.vy; m.rx += m.vx
        m.vy *= 0.94; m.vx *= 0.9
        if (reduced.current) { m.vx = 0; m.vy = 0 }
        else if (Math.abs(m.vy) < 0.05 && now - m.idleSince > 1500) {
          // drift towards the nearest face-on angle, plus a slow sway
          const rest = Math.round(m.ry / 360) * 360 - 18 + Math.sin(now / 1800) * 14
          m.ry += (rest - m.ry) * 0.02
          m.rx += (-8 + Math.cos(now / 2300) * 5 - m.rx) * 0.03
        }
      }
      m.flipOffset += (m.flipTarget - m.flipOffset) * 0.12
      const ry = m.ry + m.flipOffset
      const el = card.current
      if (!el || !stage.current) return
      el.style.transform = `rotateX(${m.rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`
      // show whichever face points at the viewer (backface-visibility isn't reliable with the edge layers)
      const back = Math.cos((ry * Math.PI) / 180) * Math.cos((m.rx * Math.PI) / 180) < 0
      if (back !== m.back) { m.back = back; el.dataset.side = back ? 'back' : 'front' }
      const facing = ((ry % 360) + 360) % 360
      stage.current.style.setProperty('--light-x', `${50 + Math.sin((facing * Math.PI) / 180) * 45}%`)
      stage.current.style.setProperty('--light-y', `${50 - m.rx * 1.1}%`)
      stage.current.style.setProperty('--foil-shift', `${(ry * 1.5) % 360}deg`)
    }
    raf = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(raf); query?.removeEventListener?.('change', changed) }
  }, [])

  const down = (event: React.PointerEvent<HTMLDivElement>) => {
    const m = motion.current
    m.dragging = true; m.lastX = event.clientX; m.lastY = event.clientY; m.vx = m.vy = 0
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const move = (event: React.PointerEvent<HTMLDivElement>) => {
    const m = motion.current
    if (!m.dragging) return
    const dx = event.clientX - m.lastX, dy = event.clientY - m.lastY
    m.lastX = event.clientX; m.lastY = event.clientY
    m.vy = dx * 0.55; m.vx = -dy * 0.35
    m.ry += m.vy
    m.rx = Math.max(-40, Math.min(40, m.rx + m.vx))
  }
  const up = (event: React.PointerEvent<HTMLDivElement>) => {
    const m = motion.current
    m.dragging = false; m.idleSince = performance.now()
    event.currentTarget.releasePointerCapture?.(event.pointerId)
  }

  const name = displayName(item)
  const number = item.number !== undefined ? `#${item.number.toLocaleString(i18n.language)}` : ''
  const subtitle = `${item.collectionName}${number && ` · ${number}`}`
  const issuedAt = useIssuedAt(item, chain)
  // identifiers and addresses aren't for the card (they can't be copied there): only what describes it
  const attributes = item.twetch && rarestFirst(item.twetch)
  const described = attributes ? item.traits : splitTraits(item.traits).described
  const { layout, shown } = traitLayout(described.length)
  const traits = described.slice(0, attributes ? 5 : shown)
  const more = described.length - traits.length

  // The app's neutral materials: a white (dark: graphite) card with a soft grey edge.
  const frame = dark ? '#262626' : '#FFFFFF'
  const edge = dark ? 'linear-gradient(135deg, #1a1a1a, #4a4a4a 45%, #222)' : 'linear-gradient(135deg, #c9c9c9, #f4f4f4 45%, #bdbdbd)'
  const rim = dark ? 'rgba(255,255,255,0.10)' : 'rgba(17,17,17,0.08)'
  const face = { position: 'absolute', inset: 0, borderRadius: '18px', overflow: 'hidden', boxShadow: `0 0 0 1px ${rim} inset, 0 30px 60px -24px rgba(0,0,0,${dark ? 0.7 : 0.35})` } as const

  return <Box ref={stage} role="img" aria-label={t('collect_card_label', { name })}
    onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={flip}
    sx={{ '--light-x': '30%', '--light-y': '30%', '--foil-shift': '0deg', perspective: '1100px', py: 2, px: 3, display: 'flex', justifyContent: 'center',
      cursor: 'grab', touchAction: 'none', userSelect: 'none', '&:active': { cursor: 'grabbing' } }}>
    <Box ref={card} data-side="front" sx={{ position: 'relative', width: { xs: 'min(100%, 30vh)', md: 'min(100%, 300px)' }, aspectRatio: '5 / 7', transformStyle: 'preserve-3d', willChange: 'transform', containerType: 'inline-size',
      '&[data-side="back"] > [data-face="front"], &[data-side="front"] > [data-face="back"]': { visibility: 'hidden' } }}>
      {EDGE_LAYERS.map(z => <Box key={z} sx={{ position: 'absolute', inset: 0, borderRadius: '18px', background: edge, transform: `translateZ(${z}px)` }} />)}

      {/* Front: the picture in its frame, the name and collection on a plate under it */}
      <Box data-face="front" sx={{ ...face, transform: `translateZ(${FACE_Z}px)`, bgcolor: frame, display: 'flex', flexDirection: 'column', p: '10px' }}>
        <Box sx={{ position: 'relative', borderRadius: '10px', overflow: 'hidden' }}>
          <CollectibleImage item={item} chain={chain} eager radius={10} />
          {/* a faint sheen and a glare that follow the light (no blend modes: they flatten the 3D in Chrome) */}
          <Box sx={{ position: 'absolute', inset: 0, opacity: dark ? 0.35 : 0.4, pointerEvents: 'none',
            background: 'conic-gradient(from var(--foil-shift) at var(--light-x) var(--light-y), rgba(255,140,200,0.16), rgba(255,225,120,0.14), rgba(120,255,210,0.14), rgba(120,190,255,0.16), rgba(210,150,255,0.16), rgba(255,140,200,0.16))' }} />
          <Box sx={{ position: 'absolute', inset: 0, pointerEvents: 'none', background: 'radial-gradient(circle at var(--light-x) var(--light-y), rgba(255,255,255,0.42), transparent 45%)' }} />
        </Box>
        <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', textAlign: 'center', px: 0.75, gap: 0.25 }}>
          <Typography component="p" dir="auto" sx={{ fontSize: fitSize(name.length, TITLE_FIT), fontWeight: 700, lineHeight: 1.15, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere' }}>{name}</Typography>
          <Typography component="p" color="text.secondary" noWrap dir="auto" sx={{ fontSize: fitSize(subtitle.length, SUBTITLE_FIT), lineHeight: 1.35, maxWidth: '100%', fontVariantNumeric: 'tabular-nums' }}>{subtitle}</Typography>
        </Box>
        {/* when it was issued, written by hand in the corner */}
        {issuedAt && <Typography component="p" sx={{ position: 'absolute', insetInlineEnd: '6%', bottom: '2.2%', m: 0, fontFamily: '"Caveat", cursive', fontWeight: 600, fontSize: '5.6cqi', lineHeight: 1,
          color: 'text.secondary', transform: 'rotate(-4deg)', whiteSpace: 'nowrap', pointerEvents: 'none' }}>
          {new Date(issuedAt).toLocaleDateString(i18n.language, { dateStyle: 'medium' })}
        </Typography>}
      </Box>

      {/* Back: what it is (collection, name, number), its traits laid out for how many there are,
          and when it came into this wallet, written by hand at the foot */}
      <Box data-face="back" sx={{ ...face, transform: `rotateY(180deg) translateZ(${FACE_Z}px)`, bgcolor: frame, display: 'flex', flexDirection: 'column', p: '6.5cqi', gap: '3.5cqi',
        backgroundImage: `radial-gradient(circle at 50% 0%, ${alpha(theme.palette.text.primary, dark ? 0.08 : 0.05)}, transparent 60%)` }}>
        <Box sx={{ textAlign: 'center', flexShrink: 0, ...(traits.length === 0 && { my: 'auto' }) }}>
          <Typography component="p" color="text.secondary" noWrap dir="auto" sx={{ fontSize: '3.3cqi', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.14em', lineHeight: 1.6 }}>{item.collectionName}</Typography>
          <Typography component="p" dir="auto" sx={{ fontSize: fitSize(name.length, { ...TITLE_FIT, max: 6.4 }), fontWeight: 700, lineHeight: 1.15, overflowWrap: 'anywhere', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{name}</Typography>
          {number && <Typography component="p" sx={{ mt: '1cqi', fontSize: '9cqi', fontWeight: 300, lineHeight: 1, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }}>{number}</Typography>}
        </Box>

        {traits.length > 0 && <>
          {/* "TRAITS", small, with a hairline running on from it */}
          <Box sx={{ display: 'flex', alignItems: 'center', gap: '2.4cqi', flexShrink: 0 }}>
            <Typography component="p" color="text.secondary" sx={{ fontSize: '2.9cqi', fontWeight: 700, letterSpacing: '0.14em', textTransform: 'uppercase', lineHeight: 1 }}>{t('collect_traits')}</Typography>
            <Box sx={{ flex: 1, height: '1px', bgcolor: rim }} />
          </Box>
          {attributes ? <Box component="dl" sx={{ m: 0 }}>
            {attributes.slice(0, traits.length).map((attribute, index) =>
              <Box key={index} sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', alignItems: 'center', gap: '0.5cqi 2cqi', py: '1.3cqi', borderBottom: `1px solid ${rim}` }}>
                <Typography component="dt" noWrap color="text.secondary" sx={{ fontSize: '3.2cqi', lineHeight: 1.2 }}>{traitLabel(attribute.name)}</Typography>
                <Typography component="dd" noWrap sx={{ m: 0, justifySelf: 'end', fontSize: '3cqi', fontWeight: 600, maxWidth: '29cqi', borderRadius: '3cqi', bgcolor: rim, px: '1.5cqi' }}>{attribute.rarity}</Typography>
                <Typography component="dd" noWrap dir="auto" sx={{ m: 0, fontSize: '4cqi', fontWeight: 600, lineHeight: 1.2 }}>{attribute.value}</Typography>
                <Typography component="dd" sx={{ m: 0, fontSize: '3.5cqi', textAlign: 'end', fontVariantNumeric: 'tabular-nums' }}>{frequency(attribute.count, item.twetch?.series, i18n.language)}</Typography>
              </Box>)}
            {more > 0 && <Typography component="p" color="text.secondary" sx={{ fontSize: '3.3cqi', pt: '1.2cqi', textAlign: 'center' }}>{t('collect_card_more_traits', { count: more })}</Typography>}
          </Box> : layout === 'list'
            // many: compact rows, key at the start and value at the end, hairlines between
            ? <Box component="dl" sx={{ m: 0, flex: 1, minHeight: 0, overflow: 'hidden' }}>
                {traits.map(([key, value]) => <Box key={key} sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '3cqi', py: '1.1cqi', '& + &': { borderTop: `1px solid ${rim}` } }}>
                  <Typography component="dt" color="text.secondary" noWrap dir="auto" sx={{ fontSize: '3.4cqi', minWidth: 0, flexShrink: 1 }}>{traitLabel(key)}</Typography>
                  <Typography component="dd" noWrap dir="auto" sx={{ m: 0, fontSize: '3.6cqi', fontWeight: 600, minWidth: 0, maxWidth: '62%', textAlign: 'end' }}>{value}</Typography>
                </Box>)}
                {more > 0 && <Typography component="p" color="text.secondary" sx={{ fontSize: '3.3cqi', pt: '1.2cqi', textAlign: 'center' }}>{t('collect_card_more_traits', { count: more })}</Typography>}
              </Box>
            // a few: tiles two across (an odd last one spans the row), from the top
            : <Box component="dl" sx={{ m: 0, flex: layout === 'tiles' ? 1 : '0 1 auto', minHeight: 0, display: 'grid', gridTemplateColumns: '1fr 1fr', gridAutoRows: layout === 'tiles' ? 'minmax(19cqi, auto)' : 'minmax(14cqi, auto)', alignContent: 'start', gap: '2.2cqi',
                '& > :last-child:nth-of-type(odd)': { gridColumn: '1 / -1' } }}>
                {/* each tile: its label small at the top, its value at the foot, so values line up across a row */}
                {traits.map(([key, value]) => <Box key={key} sx={{ minWidth: 0, borderRadius: '3cqi', border: `1px solid ${rim}`, bgcolor: alpha(theme.palette.text.primary, dark ? 0.05 : 0.025),
                  px: '3cqi', pt: layout === 'tiles' ? '2.4cqi' : '1.9cqi', pb: layout === 'tiles' ? '2.2cqi' : '1.7cqi', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '1.2cqi' }}>
                  <Typography component="dt" color="text.secondary" noWrap dir="auto" sx={{ fontSize: layout === 'tiles' ? '2.8cqi' : '2.6cqi', fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', lineHeight: 1.2 }}>{traitLabel(key)}</Typography>
                  <Typography component="dd" dir="auto" sx={{ m: 0, ...backValueSx(value, layout === 'tiles'),
                    overflowWrap: 'anywhere', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{value}</Typography>
                </Box>)}
              </Box>}
        </>}

        {/* when it came into this wallet, in a hand */}
        {receivedAt && <Typography component="p" dir="auto" sx={{ mt: 'auto', flexShrink: 0, alignSelf: 'flex-end', fontFamily: '"Caveat", cursive', fontWeight: 600, fontSize: '5.4cqi', lineHeight: 1,
          color: 'text.secondary', transform: 'rotate(-3deg)', whiteSpace: 'nowrap' }}>
          {t('collect_history_received')} {new Date(receivedAt).toLocaleDateString(i18n.language, { dateStyle: 'medium' })}
        </Typography>}
      </Box>
    </Box>
  </Box>
})

export default CollectibleCard3D
