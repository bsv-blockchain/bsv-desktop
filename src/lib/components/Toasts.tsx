/**
 * Where toasts appear: Sonner, bottom centre, as stacked cards that fan out on hover.
 * Drawn as the app's own surface (paper, hairline border, soft shadow, 14px corners) with
 * the browser's toast text (subhead, 15/20) and Ionicons tinted by status.
 *
 * Each toast is only as wide as its message (up to 560px), centred in the pile, its contents centred
 * (see themeTypography TOAST_LINE_PX for the line-length budget). Errors stay until dismissed, so each toast has a close
 * button; it is named for screen readers.
 *
 * Screen readers: two live regions here read each toast once, politely (role="status") or at
 * once for errors (role="alert"), fed by utils/toast. Sonner's own region is switched off.
 */
import { useEffect, useState } from 'react'
import type React from 'react'
import { Toaster } from 'sonner'
import { Box, GlobalStyles, useTheme } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'
import { setToastAnnouncer } from '../utils/toast'
import { AlertCircleOutlineIcon, CheckmarkCircleIcon, CloseIcon, InformationCircleOutlineIcon, WarningOutlineIcon } from './icons'
import { SIDEBAR_DURATION_MS, SIDEBAR_EASE } from '../navigation/sidebarState'

export default function Toasts() {
  const theme = useTheme()
  const { t } = useTranslation()
  const { palette, tokens } = theme
  const [polite, setPolite] = useState('')
  const [assertive, setAssertive] = useState('')

  useEffect(() => {
    // Toasts within one tick are read together, so a quick second toast can't replace the first
    // before it is read; the timers stop with the component.
    const regions = {
      polite: { set: setPolite, queue: [] as string[], timer: 0 },
      assertive: { set: setAssertive, queue: [] as string[], timer: 0 },
    }
    setToastAnnouncer((text, type) => {
      const region = type === 'error' ? regions.assertive : regions.polite
      region.queue.push(text)
      if (region.timer) return
      // Clear first so the same message twice is read twice.
      region.set('')
      region.timer = window.setTimeout(() => {
        region.timer = 0
        region.set(region.queue.join(' '))
        region.queue = []
      }, 50)
    })
    // Sonner's container announces politely on its own; ours already did.
    const silence = () => document.querySelectorAll('section[aria-live]').forEach(el => { if (el.querySelector('[data-sonner-toaster]') || el.hasAttribute('data-sonner-toaster') || el.getAttribute('aria-label')?.startsWith('Notifications')) el.setAttribute('aria-live', 'off') })
    silence()
    const observer = new MutationObserver(silence)
    observer.observe(document.body, { childList: true, subtree: true })
    return () => { setToastAnnouncer(null); observer.disconnect(); window.clearTimeout(regions.polite.timer); window.clearTimeout(regions.assertive.timer) }
  }, [])

  const icon = (Icon: typeof InformationCircleOutlineIcon, color: string) => <Icon sx={{ fontSize: 20, color }} />

  return (
    <>
      {/* Selectors repeat [data-styled] to outrank Sonner's own stylesheet, which loads after ours. */}
      <GlobalStyles styles={{
        '[data-sonner-toaster] [data-sonner-toast][data-styled][data-styled]': {
          ...theme.typography.body2,
          lineHeight: 20 / 15,
          // Only as wide as what it says, centred in the pile (left/right 0 + auto margins on an
          // absolutely placed toast), its icon and words centred within it.
          width: 'fit-content', left: 0, right: 0, marginLeft: 'auto', marginRight: 'auto',
          justifyContent: 'center', textAlign: 'center',
          // Less on the left: the close button on the right already reads as space, so equal padding looked left-heavy.
          padding: '12px 40px 12px 20px',
          gap: 10,
          boxShadow: theme.palette.mode === 'dark' ? '0 12px 32px -8px rgba(0,0,0,0.7)' : '0 12px 32px -10px rgba(21,24,30,0.22), 0 2px 6px -2px rgba(21,24,30,0.08)',
          // Keep long messages readable at narrow widths / 200% zoom (WCAG 1.4.10).
          maxWidth: 'min(560px, calc(100vw - 32px))',
          overflowWrap: 'anywhere',
        },
        '[data-sonner-toaster] [data-sonner-toast][data-styled][data-styled] [data-icon]': { width: 20, height: 20, margin: 0 },
        '[data-sonner-toaster] [data-sonner-toast][data-styled][data-styled] [data-title]': { fontWeight: 400 },
        '[data-sonner-toaster] [data-sonner-toast][data-styled][data-styled] [data-close-button]': {
          // Quiet, on the right and centred on the toast's height (Sonner puts it over the top-left edge): no fill or
          // edge until hovered. 24px keeps the target big enough (WCAG 2.5.8).
          left: 'auto', right: 10, top: '50%', transform: 'translateY(-50%)',
          background: 'transparent', border: 0, color: palette.text.secondary, opacity: 0.7,
          width: 24, height: 24, borderRadius: 6,
          '& svg': { width: 12, height: 12 },
          '&:hover': { background: tokens.fillTertiary, color: palette.text.primary, opacity: 1 },
          '&:focus-visible': { outline: `3px solid ${tokens.focusRing}`, outlineOffset: 2 },
        },
        // Undo / Retry: a quiet text button in the one blue, as in BSV Browser.
        '[data-sonner-toaster] [data-sonner-toast][data-styled][data-styled] [data-button]': {
          background: 'transparent', color: palette.info.main, fontWeight: 600, fontSize: 15,
          height: 32, padding: '0 10px', marginLeft: 4, borderRadius: 8,
          '&:hover': { background: tokens.fillTertiary },
          '&:focus-visible': { outline: `3px solid ${tokens.focusRing}`, outlineOffset: 2 },
        },
        // Centred on the page, not the window: --content-offset is the sidebar's share of the width
        // (set by the dashboard; 0 elsewhere). Sonner's narrow-screen layout (≤ 600px) keeps its own.
        '@media (min-width: 601px)': { '[data-sonner-toaster][data-sonner-toaster][data-x-position="center"]': { left: 'calc(50% + var(--content-offset, 0px) / 2)', transition: `left ${SIDEBAR_DURATION_MS}ms ${SIDEBAR_EASE}` } },
        '@media (prefers-reduced-motion: reduce)': { '[data-sonner-toaster] [data-sonner-toast]': { transition: 'opacity 0.01ms !important' } },
      }} />
      <Toaster
        position="bottom-center"
        // Inline, after Sonner's own defaults (which set --width inline and the theme colours by
        // a rule that would otherwise win): the app's surface, border, ink and the 400px width.
        style={{
          // The pile's width (the widest a toast gets); each toast is only as wide as its message.
          '--width': 'min(560px, calc(100vw - 32px - var(--content-offset, 0px)))',
          '--border-radius': '14px',
          '--normal-bg': palette.background.paper,
          // No outline; in dark mode a faint rim keeps the toast off the near-black canvas.
          '--normal-border': palette.mode === 'dark' ? 'rgba(255, 255, 255, 0.06)' : 'transparent',
          '--normal-text': palette.text.primary,
          fontFamily: theme.typography.fontFamily,
        } as React.CSSProperties}
        theme={theme.palette.mode}
        // Above the announcement bar when it shows (--announcement-height is 0 otherwise).
        offset={{ bottom: 'calc(24px + var(--announcement-height, 0px))' } as any}
        gap={8}
        visibleToasts={3}
        closeButton
        containerAriaLabel={t('toasts_region')}
        icons={{
          success: icon(CheckmarkCircleIcon, palette.success.main),
          error: icon(AlertCircleOutlineIcon, palette.error.main),
          warning: icon(WarningOutlineIcon, palette.warning.main),
          info: icon(InformationCircleOutlineIcon, palette.info.main),
          close: <CloseIcon sx={{ fontSize: 14 }} />,
        }}
        toastOptions={{ closeButtonAriaLabel: t('a11y_dismiss_notification') }}
      />
      <Box component="span" role="status" sx={visuallyHidden}>{polite}</Box>
      <Box component="span" role="alert" sx={visuallyHidden}>{assertive}</Box>
    </>
  )
}
