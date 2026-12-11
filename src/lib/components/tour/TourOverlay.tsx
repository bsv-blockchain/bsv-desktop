import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Box, Button, Paper, Stack, Typography } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { TOUR_STEPS } from './tourSteps'
import { spotlightRect, type Rect } from './tourGeometry'
import { useTour } from './TourContext'
import { LockArt } from '../art/LockArt'
import { InboxArt } from '../art/InboxArt'
import { RequestsArt } from '../art/RequestsArt'
import { AppsArt } from '../art/AppsArt'
import { PermissionsArt } from '../art/PermissionsArt'
import { ActivityArt } from '../art/ActivityArt'
import { StorageArt } from '../art/StorageArt'
import { HealthyArt } from '../art/HealthyArt'

const PADDING = 8
const CARD_WIDTH = 340
/** About how tall the card is (header picture, words, buttons), for placing it beside its target. */
const CARD_HEIGHT = 380
const ART_HEIGHT = 164

/** Each step's picture: the app's animated illustrations, looping in the card's header. */
const STEP_ART: Record<string, () => JSX.Element> = {
  welcome: () => <LockArt scale={0.68} />,
  balance: () => <InboxArt scale={0.86} />,
  pay: () => <RequestsArt scale={0.86} />,
  apps: () => <AppsArt scale={0.84} />,
  approvals: () => <PermissionsArt scale={0.86} />,
  activity: () => <ActivityArt scale={0.84} />,
  settings: () => <StorageArt scale={0.86} />,
  help: () => <HealthyArt scale={0.86} />,
}

function measure(target?: string): Rect | null {
  if (!target) return null
  const el = document.querySelector(`[data-tour="${target}"]`)
  if (!el) return null
  const r = el.getBoundingClientRect()
  return spotlightRect({ top: r.top, left: r.left, width: r.width, height: r.height }, PADDING, { width: window.innerWidth, height: window.innerHeight })
}

function cardPosition(hole: Rect | null): { top: number; left: number } {
  const vw = window.innerWidth, vh = window.innerHeight
  // Every branch clamps left to 16px so the card never runs off a narrow window.
  if (!hole) return { top: Math.max(16, vh / 2 - CARD_HEIGHT / 2), left: Math.max(16, vw / 2 - CARD_WIDTH / 2) }
  const left = Math.max(16, Math.min(Math.max(16, hole.left), vw - CARD_WIDTH - 16))
  const below = hole.top + hole.height + 12
  if (below + CARD_HEIGHT < vh) return { top: below, left }
  const right = hole.left + hole.width + 12
  if (right + CARD_WIDTH + 16 < vw) return { top: Math.max(16, Math.min(hole.top, vh - CARD_HEIGHT - 16)), left: Math.max(16, right) }
  return { top: Math.max(16, hole.top - CARD_HEIGHT - 12), left }
}

const reducedMotion = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * The guided tour card. A modal dialog: focus moves into it and stays there
 * (Tab cycles inside it; Esc or "Skip tour" leaves), each step is announced,
 * and focus goes back to where it was when the tour ends (WCAG 2.1.1, 2.1.2, 2.4.3, 4.1.3).
 */
export default function TourOverlay() {
  const { t } = useTranslation()
  const { index, next, back, stop } = useTour()
  const step = TOUR_STEPS[index]
  const [hole, setHole] = useState<Rect | null>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const nextRef = useRef<HTMLButtonElement>(null)

  // Remember what had focus before the tour, and return to it afterwards.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    nextRef.current?.focus()
    return () => {
      const fallback = document.querySelector('main') as HTMLElement | null
      const target = opener && opener !== document.body && document.contains(opener) ? opener : fallback
      if (target) {
        if (target === fallback && !target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1')
        // After the overlay unmounts, so its focus handling doesn't fight this.
        window.setTimeout(() => target.focus(), 0)
      }
    }
  }, [])

  // Poll briefly after each step change (the route may still be rendering), then follow resize/scroll.
  useLayoutEffect(() => {
    setHole(measure(step.target))
    let tries = 0
    const timer = window.setInterval(() => { setHole(measure(step.target)); if (++tries >= 15) window.clearInterval(timer) }, 100)
    const update = () => setHole(measure(step.target))
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    if (step.target) document.querySelector(`[data-tour="${step.target}"]`)?.scrollIntoView?.({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' })
    return () => { window.clearInterval(timer); window.removeEventListener('resize', update); window.removeEventListener('scroll', update, true) }
  }, [step.target])

  // Keep focus in the card when a step change (route change, drawer) moves it elsewhere.
  useEffect(() => {
    const id = window.setTimeout(() => {
      if (!cardRef.current?.contains(document.activeElement)) nextRef.current?.focus()
    }, 150)
    return () => window.clearTimeout(id)
  }, [index])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); stop() }
      else if (e.key === 'ArrowRight') next()
      else if (e.key === 'ArrowLeft') back()
      else if (e.key === 'Tab' && cardRef.current) {
        const focusable = Array.from(cardRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'))
        if (!focusable.length) return
        const first = focusable[0], last = focusable[focusable.length - 1]
        const inside = cardRef.current.contains(document.activeElement)
        if (e.shiftKey && (document.activeElement === first || !inside)) { e.preventDefault(); last.focus() }
        else if (!e.shiftKey && (document.activeElement === last || !inside)) { e.preventDefault(); first.focus() }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [next, back, stop])

  const pos = cardPosition(hole)
  const last = index === TOUR_STEPS.length - 1
  const stepLabel = t('a11y_tour_step', { current: index + 1, total: TOUR_STEPS.length })
  return createPortal(<Box role="dialog" aria-modal="true" aria-labelledby="tour-step-title" aria-describedby="tour-step-body" sx={{ position: 'fixed', inset: 0, zIndex: theme => theme.zIndex.drawer + 1 }}>
    {hole
      ? <Box aria-hidden sx={{ position: 'fixed', top: hole.top, left: hole.left, width: hole.width, height: hole.height, borderRadius: 3, boxShadow: theme => `0 0 0 9999px ${theme.tokens.scrim}`, transition: 'all 200ms ease', pointerEvents: 'none' }} />
      : <Box aria-hidden sx={{ position: 'fixed', inset: 0, bgcolor: theme => theme.tokens.scrim }} />}
    <Paper ref={cardRef} elevation={8} sx={{ position: 'fixed', top: pos.top, left: pos.left, width: CARD_WIDTH, maxWidth: 'calc(100vw - 32px)', maxHeight: 'calc(100vh - 32px)', overflowY: 'auto', p: 0, borderRadius: 4, transition: 'top 220ms ease, left 220ms ease',
      // Floating: lifted by its shadow, not outlined; a faint rim keeps the edge in dark mode.
      boxShadow: theme => theme.palette.mode === 'dark' ? `${theme.shadows[8]}, 0 0 0 1px rgba(255, 255, 255, 0.06)` : theme.shadows[8] }}>
      {/* The step's picture, looping, on a soft tint; it fades in fresh on each step (keyed). */}
      {STEP_ART[step.id] && <Box aria-hidden="true" sx={{ height: ART_HEIGHT, display: 'grid', placeItems: 'center', overflow: 'hidden',
        background: theme => `radial-gradient(120% 90% at 50% 0%, ${theme.tokens.fillSecondary}, transparent 70%), linear-gradient(180deg, ${theme.tokens.sheetTop}, transparent)` }}>
        <Box key={step.id} sx={{ animation: 'tourArtIn 360ms cubic-bezier(0.22, 1, 0.36, 1)', '@keyframes tourArtIn': { from: { opacity: 0, transform: 'translateY(6px) scale(0.98)' }, to: { opacity: 1, transform: 'none' } }, '@media (prefers-reduced-motion: reduce)': { animation: 'none' } }}>
          {STEP_ART[step.id]()}
        </Box>
      </Box>}
      <Box sx={{ p: 3, pt: 2.5 }}>
      {/* "4/8" before the title, quiet; screen readers hear "Step 4 of 8". */}
      <Typography id="tour-step-title" variant="h5" component="h2" sx={{ mb: 1 }}>
        <Box component="span" aria-hidden="true" sx={{ color: 'text.secondary', fontWeight: 500, fontVariantNumeric: 'tabular-nums', mr: 1 }}>{index + 1}/{TOUR_STEPS.length}</Box>
        <Box component="span" id="tour-step-count" sx={visuallyHidden}>{stepLabel}. </Box>
        {t(`tour_${step.id}_title`, { defaultValue: step.title })}
      </Typography>
      <Typography id="tour-step-body" variant="body2" color="text.secondary">{t(`tour_${step.id}_body`, { defaultValue: step.body })}</Typography>
      {/* Announces each new step while focus stays on Next. */}
      <Box role="status" sx={visuallyHidden}>{`${stepLabel}. ${t(`tour_${step.id}_title`, { defaultValue: step.title })}. ${t(`tour_${step.id}_body`, { defaultValue: step.body })}`}</Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1} sx={{ mt: 3 }}>
        <Button size="small" onClick={stop} sx={{ color: 'text.secondary', minHeight: 32 }}>Skip tour</Button>
        <Stack direction="row" gap={1}>
          {index > 0 && <Button size="small" onClick={back} sx={{ minHeight: 32 }}>Back</Button>}
          <Button ref={nextRef} size="small" variant="contained" onClick={next} sx={{ minHeight: 32 }}>{last ? 'Done' : 'Next'}</Button>
        </Stack>
      </Stack>
      </Box>
    </Paper>
  </Box>, document.body)
}
