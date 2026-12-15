/**
 * Drawing pieces for the empty-state illustrations, ported from BSV Browser's
 * components/art/Glass.tsx: frosted glass cards in the app's monochrome ink. Plain
 * elements (no images), so they follow light and dark mode and stay sharp at every size.
 */
import type { ReactNode } from 'react'
import { Box, useTheme, type SxProps, type Theme } from '@mui/material'
import type { SvgIconComponent } from '@mui/icons-material'
import { glint as glintKeyframes, EASE_IN_OUT, loop, SLOW_MS } from './motion'

/** The ink every illustration draws with, at the opacities it uses (same values as the browser). */
export function useArtInk() {
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const ink = theme.tokens.textPrimary
  return {
    isDark,
    ink,
    /** skeleton text lines */
    line: isDark ? 'rgba(245,245,245,0.22)' : 'rgba(17,17,17,0.14)',
    /** a fainter line, the second line of a row */
    lineSoft: isDark ? 'rgba(245,245,245,0.12)' : 'rgba(17,17,17,0.08)',
    /** glass: fill, rim and the sheen along its top */
    glassFill: isDark ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.78)',
    glassRim: isDark ? 'rgba(255,255,255,0.16)' : 'rgba(21,24,30,0.09)',
    sheen: isDark ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.9)',
    shadow: isDark ? 'rgba(0,0,0,0.55)' : 'rgba(21,24,30,0.16)',
    /** the soft pool of light the picture sits in */
    glow: isDark ? '245,245,245' : '17,17,17',
    /** ink for marks drawn on a solid ink fill */
    onInk: theme.tokens.textOnAccent,
    /** an opaque match for the glass, for cut-outs drawn over it */
    glassOpaque: isDark ? '#252525' : '#FDFDFD',
  }
}

/**
 * The stage an illustration is drawn on: a fixed box, hidden from screen readers (the words
 * under it carry the meaning). Children position themselves inside it.
 */
export function ArtStage({ width = 240, height = 168, scale = 1, children }: {
  width?: number
  height?: number
  /** draw the picture smaller (e.g. 0.75 inside a card section); the layout box shrinks with it */
  scale?: number
  children: ReactNode
}) {
  return (
    <Box aria-hidden="true" sx={{ width: width * scale, height: height * scale, pointerEvents: 'none', userSelect: 'none', flexShrink: 0 }}>
      <Box sx={{ position: 'relative', width, height, transform: scale === 1 ? undefined : `scale(${scale})`, transformOrigin: 'top left' }}>
        {children}
      </Box>
    </Box>
  )
}

/** Every illustration takes these: `scale` for compact spots. */
export interface ArtProps { scale?: number }

/** Centres its children on the stage. */
export function Center({ children, sx }: { children: ReactNode; sx?: SxProps<Theme> }) {
  return <Box sx={[{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }, ...(Array.isArray(sx) ? sx : [sx])]}>{children}</Box>
}

/** A card's resting tilt: a little perspective so the glass reads as an object. */
export const tilt = ({ rx = 0, ry = 0, rz = 0 }: { rx?: number; ry?: number; rz?: number } = {}) =>
  ({ transform: `perspective(600px) rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(${rz}deg)` })

/**
 * A frosted glass card: translucent fill, hairline rim, a sheen fading down from the top
 * edge and a soft drop shadow. Children draw on the glass.
 */
export function GlassCard({ width, height, radius = 14, glint = false, glintDelay = 0, sx, children }: {
  width: number
  height: number
  radius?: number
  /** a band of light crosses the glass now and then */
  glint?: boolean
  glintDelay?: number
  sx?: SxProps<Theme>
  children?: ReactNode
}) {
  const c = useArtInk()
  return (
    <Box sx={[{
      position: 'relative', width, height, borderRadius: `${radius}px`,
      bgcolor: c.glassFill, border: `0.5px solid ${c.glassRim}`,
      boxShadow: `0 10px 24px -6px ${c.shadow}, 0 2px 6px -2px ${c.shadow}`,
      backdropFilter: 'blur(14px) saturate(1.4)',
    }, ...(Array.isArray(sx) ? sx : [sx])]}>
      <Box sx={{ position: 'absolute', inset: 0, borderRadius: `${radius}px`, overflow: 'hidden' }}>
        <Box sx={{ position: 'absolute', left: 0, right: 0, top: 0, height: '60%', background: `linear-gradient(180deg, ${c.sheen} 0%, transparent 100%)` }} />
        {glint && (
          <Box sx={{
            position: 'absolute', top: -height * 0.5, left: 0, width: 26, height: height * 2,
            background: `linear-gradient(90deg, transparent, ${c.isDark ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.81)'}, transparent)`,
            transform: 'translateX(-160px) rotate(20deg)',
            ...loop(glintKeyframes, { duration: SLOW_MS, delay: glintDelay, easing: EASE_IN_OUT }),
          }} />
        )}
      </Box>
      <Box sx={{ position: 'relative', width: '100%', height: '100%' }}>{children}</Box>
    </Box>
  )
}

/** A rounded skeleton bar standing in for a line of text. */
export function Bar({ width, height = 6, soft, sx }: { width: number | string; height?: number; soft?: boolean; sx?: SxProps<Theme> }) {
  const c = useArtInk()
  return <Box sx={[{ width, height, borderRadius: `${height / 2}px`, bgcolor: soft ? c.lineSoft : c.line, flexShrink: 0 }, ...(Array.isArray(sx) ? sx : [sx])]} />
}

/** The pool of soft light a picture sits in: a blurred ellipse in the ink colour. */
export function SoftGlow({ left, top, width, height, opacity = 0.07 }: { left: number; top: number; width: number; height: number; opacity?: number }) {
  const c = useArtInk()
  return <Box sx={{ position: 'absolute', left: left - 36, top: top - 36, width: width + 72, height: height + 72, background: `radial-gradient(50% 50% at 50% 50%, rgba(${c.glow},${opacity}) 0%, rgba(${c.glow},${opacity * 0.5}) 55%, rgba(${c.glow},0) 100%)` }} />
}

/** The shadow a tilted card casts on the ground beneath it. */
export function GroundShadow({ left, top, width }: { left: number; top: number; width: number }) {
  const c = useArtInk()
  return <Box sx={{ position: 'absolute', left, top, width, height: 22, background: `radial-gradient(50% 50% at 50% 50%, rgba(0,0,0,${c.isDark ? 0.55 : 0.18}) 0%, rgba(0,0,0,0) 100%)` }} />
}

/**
 * A short word drawn on the art. Decoration (the stage hides it from screen readers), so it
 * keeps its size and truncates rather than wrapping when a language runs long.
 */
export function ArtWord({ children, size = 10, weight = 600, soft = false, maxWidth, color, sx }: {
  children: ReactNode
  size?: number
  weight?: 400 | 600 | 700
  soft?: boolean
  maxWidth?: number
  color?: string
  sx?: SxProps<Theme>
}) {
  const c = useArtInk()
  return (
    <Box component="span" sx={[{ display: 'block', fontSize: size, lineHeight: 1.3, fontWeight: weight, color: color ?? c.ink, opacity: soft ? 0.6 : 1, maxWidth, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontVariantNumeric: 'tabular-nums' }, ...(Array.isArray(sx) ? sx : [sx])]}>
      {children}
    </Box>
  )
}

/** A round mark: an icon in a disc, solid ink or soft. */
export function ArtDot({ icon: Icon, size = 22, solid = false }: { icon: SvgIconComponent; size?: number; solid?: boolean }) {
  const c = useArtInk()
  return (
    <Box sx={{ width: size, height: size, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: solid ? c.ink : c.lineSoft, flexShrink: 0 }}>
      <Icon sx={{ fontSize: size * 0.55, color: solid ? c.onInk : c.ink, opacity: solid ? 1 : 0.6 }} />
    </Box>
  )
}

/** A glass chip with an optional icon and a word: tags, confirmations, results. */
export function ArtChip({ word, icon: Icon, height = 24, solid = false, tone, sx }: {
  word: ReactNode
  icon?: SvgIconComponent
  height?: number
  /** inverted (ink fill), for the moment something is confirmed */
  solid?: boolean
  /** money going out (red) or coming in (green): filled in that colour, white text */
  tone?: 'out' | 'in'
  sx?: SxProps<Theme>
}) {
  const c = useArtInk()
  const theme = useTheme()
  const toneFill = tone === 'out' ? theme.palette.error.main : tone === 'in' ? theme.palette.success.main : undefined
  const filled = solid || !!toneFill
  const fg = toneFill ? '#fff' : solid ? c.onInk : c.ink
  return (
    <Box sx={[{
      display: 'inline-flex', alignItems: 'center', gap: '4px', height, px: '9px', borderRadius: `${height / 2}px`,
      bgcolor: toneFill ?? (solid ? c.ink : c.glassFill), border: `0.5px solid ${filled ? 'transparent' : c.glassRim}`,
      boxShadow: `0 6px 14px -4px ${c.shadow}`, backdropFilter: filled ? undefined : 'blur(10px)',
    }, ...(Array.isArray(sx) ? sx : [sx])]}>
      {Icon && <Icon sx={{ fontSize: height * 0.5, color: fg }} />}
      {/* Plain words are drawn (a pseudo-element), not text: a picture's "+500" is decoration, so
          contrast checkers and text selection don't treat it as content (the stage is aria-hidden). */}
      <ArtWord size={height * 0.42} color={fg}>{typeof word === 'string' || typeof word === 'number' ? <Box component="span" dir="ltr" data-art-word={String(word)} sx={{ unicodeBidi: 'isolate', '&::before': { content: 'attr(data-art-word)' } }} /> : word}</ArtWord>
    </Box>
  )
}
