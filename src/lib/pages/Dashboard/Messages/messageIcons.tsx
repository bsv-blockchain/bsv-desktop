/**
 * Glyphs Messages needs that Ionicons doesn't have (the composer's formatting toolbar, @ and #),
 * drawn on the Ionicons canvas (512) with its round 32px stroke, so they sit beside the generated
 * icons (components/icons) without a difference in weight.
 */
import { forwardRef, memo } from 'react'
import { SvgIcon, type SvgIconProps } from '@mui/material'
import type { SvgIconComponent } from '@mui/icons-material'

function glyph (name: string, d: string, width = 32, dots: Array<[number, number]> = []): SvgIconComponent {
  const Icon = forwardRef<SVGSVGElement, SvgIconProps>(function Icon (props, ref) {
    return <SvgIcon ref={ref} viewBox="0 0 512 512" {...props}>
      <path fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={width} d={d} />
      {dots.map(([cx, cy]) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={22} fill="currentColor" />)}
    </SvgIcon>
  })
  Icon.displayName = name
  const memoised = memo(Icon) as unknown as SvgIconComponent
  ;(memoised as any).muiName = (SvgIcon as any).muiName
  return memoised
}

export const BoldIcon = glyph('BoldIcon', 'M168 104h100a68 68 0 010 136H168zM168 240h116a76 76 0 010 152H168z', 44)
export const ItalicIcon = glyph('ItalicIcon', 'M232 104h152M128 408h152M312 104L200 408', 36)
export const StrikeIcon = glyph('StrikeIcon', 'M344 160c-14-30-48-56-92-56-52 0-92 30-92 72 0 28 16 46 48 60M176 352c14 32 48 56 92 56 54 0 92-30 92-74 0-20-8-36-22-48M96 256h320', 36)
export const BulletsIcon = glyph('BulletsIcon', 'M192 144h232M192 256h232M192 368h232', 32, [[104, 144], [104, 256], [104, 368]])
export const NumbersIcon = glyph('NumbersIcon', 'M192 144h232M192 256h232M192 368h232M88 112l24-16v80M84 232c4-12 14-20 28-20 16 0 26 10 26 22 0 20-54 44-54 60h56M84 344c4-10 14-16 28-16 14 0 26 8 26 20s-12 20-26 20c16 0 28 8 28 22s-12 22-28 22c-14 0-24-6-28-16', 24)
export const QuoteIcon = glyph('QuoteIcon', 'M112 112v288M192 176h224M192 256h224M192 336h160', 36)
export const AtIcon = glyph('AtIcon', 'M320 256a64 64 0 11-128 0 64 64 0 01128 0zM320 192v88c0 30 18 48 44 48 34 0 52-32 52-72 0-92-72-160-160-160S96 164 96 256s72 160 160 160c36 0 68-10 94-28', 32)
export const HashIcon = glyph('HashIcon', 'M200 96l-40 320M352 96l-40 320M112 192h320M80 320h320', 32)

/** Sparkles (an agent): one large four-pointed star and a small one, filled. */
export const SparklesIcon = (() => {
  const Icon = forwardRef<SVGSVGElement, SvgIconProps>(function Icon (props, ref) {
    return <SvgIcon ref={ref} viewBox="0 0 512 512" {...props}>
      <path fill="currentColor" d="M208 64c12 76 36 112 112 128-76 16-100 52-112 128-12-76-36-112-112-128 76-16 100-52 112-128zM384 272c7 44 21 65 64 74-43 9-57 30-64 74-7-44-21-65-64-74 43-9 57-30 64-74z" />
    </SvgIcon>
  })
  Icon.displayName = 'SparklesIcon'
  const memoised = memo(Icon) as unknown as SvgIconComponent
  ;(memoised as any).muiName = (SvgIcon as any).muiName
  return memoised
})()
