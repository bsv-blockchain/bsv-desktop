/**
 * Money out and money in, as diagonal arrows (Revolut, Wise, Phantom): up-right for paying,
 * down-left for getting paid. Drawn on the Ionicons canvas and stroke, so they sit beside the
 * generated icons (./index.tsx) without a difference in weight.
 */
import { forwardRef, memo } from 'react'
import { SvgIcon, type SvgIconProps } from '@mui/material'
import type { SvgIconComponent } from '@mui/icons-material'

function diagonal(name: string, d: string): SvgIconComponent {
  const Icon = forwardRef<SVGSVGElement, SvgIconProps>(function Icon(props, ref) {
    return <SvgIcon ref={ref} viewBox="0 0 512 512" {...props}><path fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={48} d={d} /></SvgIcon>
  })
  Icon.displayName = name
  const memoised = memo(Icon) as unknown as SvgIconComponent
  ;(memoised as any).muiName = (SvgIcon as any).muiName
  return memoised
}

/** Pay / money out: an arrow to the top right. */
export const ArrowUpRightIcon = diagonal('ArrowUpRightIcon', 'M184 136h192v192M368 144L136 376')
/** Get paid / money in: an arrow to the bottom left. */
export const ArrowDownLeftIcon = diagonal('ArrowDownLeftIcon', 'M328 376H136V184M144 368l232-232')
