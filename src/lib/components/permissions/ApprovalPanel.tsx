/**
 * The approval popup's content (electron/approvalPanel.ts; approvalSurface.ts opens its window).
 *
 * `PanelPortal` draws into the popup's document with its own style cache, and sends MUI's own
 * floating layers (tooltips, popovers) there too, instead of into the hidden main window.
 * `PanelShell` is the popup's layout: a header with "Open BSV Browser", the prompt's content
 * (scrolling when it's taller than the screen allows) and its buttons pinned under it. It reports
 * its natural height, so main can size the window to it.
 *
 * `ApprovalPanelHost` (mounted once, in UserInterface) follows main: the app's window came forward
 * (the prompt moves to its bottom sheet), or a request waits for the wallet to be unlocked (the
 * unlock card).
 */
import { createContext, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { CacheProvider } from '@emotion/react'
import { Box, Button, CircularProgress, IconButton, Tooltip, Typography } from '@mui/material'
import { ThemeProvider, useTheme, type Theme } from '@mui/material/styles'
import { useTranslation } from 'react-i18next'

import { FingerPrintOutlineIcon, LockClosedOutlineIcon, OpenOutlineIcon } from '../icons'
import { moveApprovalsToSheet, setApprovalLocked, useApprovalSurface } from './approvalSurface'

const bridge = () => (typeof window === 'undefined' ? undefined : window.electronAPI?.approvals)

/** True inside the popup: prompts there use their compact forms (a duration menu, one-line buttons). */
export const InApprovalPanel = createContext(false)

/** Draws children into the popup (nothing when it isn't open). */
export function PanelPortal ({ children }: { children: ReactNode }) {
  const surface = useApprovalSurface()
  const root = surface.root
  const panelTheme = useCallback((outer: Theme): Theme => ({
    ...outer,
    components: {
      ...outer.components,
      MuiPopover: { ...outer.components?.MuiPopover, defaultProps: { ...outer.components?.MuiPopover?.defaultProps, container: root } },
      MuiPopper: { ...outer.components?.MuiPopper, defaultProps: { ...outer.components?.MuiPopper?.defaultProps, container: root } },
      MuiModal: { ...outer.components?.MuiModal, defaultProps: { ...outer.components?.MuiModal?.defaultProps, container: root } },
      MuiTooltip: { ...outer.components?.MuiTooltip, defaultProps: { ...outer.components?.MuiTooltip?.defaultProps, PopperProps: { container: root } } },
    } as Theme['components'],
  }), [root])
  if (surface.mode !== 'panel' || !root || !surface.cache) return null
  return createPortal(
    <CacheProvider value={surface.cache}>
      <ThemeProvider theme={panelTheme}>{children}</ThemeProvider>
    </CacheProvider>,
    root,
  )
}

/** "Open BSV Browser" (↗): the request moves into the app's window. */
export function PanelOpenButton ({ sx }: { sx?: object }) {
  const { t } = useTranslation()
  return (
    <Tooltip title={t('approval_panel_open_app')}>
      <IconButton size="small" aria-label={t('approval_panel_open_app')} onClick={() => bridge()?.openApp()} sx={{ color: 'text.secondary', ...sx }}>
        <OpenOutlineIcon sx={{ fontSize: 18 }} />
      </IconButton>
    </Tooltip>
  )
}

export interface PanelShellProps {
  /** the heading that names the popup (a prompt's question) */
  labelledBy: string
  describedBy?: string
  /** Escape: the prompt's deny, as in the bottom sheet */
  onEscape?: () => void
  busy?: boolean
  actions?: ReactNode
  /** a header of its own (a prompt's app and question), which places PanelOpenButton itself; "BSV Browser" and ↗ without it */
  header?: ReactNode
  children: ReactNode
}

export function PanelShell ({ labelledBy, describedBy, onEscape, busy = false, actions, header, children }: PanelShellProps) {
  const { t } = useTranslation()
  const theme = useTheme()
  const shellRef = useRef<HTMLDivElement | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const innerRef = useRef<HTMLDivElement | null>(null)
  const escape = useRef(onEscape)
  escape.current = busy ? undefined : onEscape
  const background = (theme as any).tokens?.sheetBase as string | undefined
  // Windows puts the popup above a bottom taskbar: there it rises; by a menu bar it drops.
  const [fromBelow] = useState(() => {
    const view = typeof window === 'undefined' ? null : window
    return !!view && /Windows/i.test(view.navigator.userAgent)
  })

  // The popup's natural height: the header and buttons plus all the content, as if nothing scrolled.
  useLayoutEffect(() => {
    const shell = shellRef.current
    const scroller = scrollRef.current
    const inner = innerRef.current
    const view = shell?.ownerDocument.defaultView
    if (!shell || !scroller || !inner || !view) return
    let last = 0
    const report = () => {
      const height = Math.ceil(shell.offsetHeight - scroller.clientHeight + inner.offsetHeight)
      if (Math.abs(height - last) < 1) return
      last = height
      bridge()?.panelSize({ height, background })
    }
    report()
    // The popup's own ResizeObserver: the hidden main window's would wait for that window to paint.
    const Observer = (view as typeof window).ResizeObserver
    const observer = Observer ? new Observer(report) : null
    observer?.observe(inner)
    observer?.observe(shell)
    return () => observer?.disconnect()
  }, [background])

  // Leaving: a still copy of the card stays put while main fades the window out, or until the next
  // card (in the same popup) has settled, then fades itself. Before React removes the real one.
  useLayoutEffect(() => {
    const shell = shellRef.current
    return () => {
      const root = shell?.parentElement
      if (!shell || !root || !root.isConnected) return
      const ghost = shell.cloneNode(true) as HTMLElement
      ghost.removeAttribute('role')
      ghost.setAttribute('aria-hidden', 'true')
      ghost.setAttribute('inert', '')
      ghost.setAttribute('data-approval-ghost', '')
      Object.assign(ghost.style, { position: 'fixed', inset: '0', zIndex: '1', pointerEvents: 'none', transition: 'opacity 160ms ease-out' })
      root.appendChild(ghost)
    }
  }, [])
  // A new card took the popup: the previous one's copy fades away over it.
  useLayoutEffect(() => {
    const root = shellRef.current?.parentElement
    if (!root) return
    for (const ghost of Array.from(root.querySelectorAll<HTMLElement>('[data-approval-ghost]'))) {
      ghost.style.opacity = '0'
      setTimeout(() => ghost.remove(), 200)
    }
  }, [])

  // Escape denies, as in the sheet; ⌘↵ is handled by PermissionActions in this window.
  useEffect(() => {
    const view = shellRef.current?.ownerDocument.defaultView
    if (!view) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !escape.current) return
      event.preventDefault()
      escape.current()
    }
    view.addEventListener('keydown', onKeyDown)
    return () => view.removeEventListener('keydown', onKeyDown)
  }, [])

  return (
    <Box
      ref={shellRef}
      data-approval-panel=""
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      sx={{
        height: '100vh', display: 'flex', flexDirection: 'column', overflow: 'hidden',
        color: 'text.primary', fontFamily: theme.typography.fontFamily,
        backgroundImage: (th: any) => `linear-gradient(180deg, ${th.tokens.sheetTop} 0%, ${th.tokens.sheetBase} 100%)`,
        colorScheme: theme.palette.mode,
        // Coming in: the card settles from the side the icon is on while the window fades in (main).
        // Only a fade with Reduce motion on.
        '@keyframes approvalPanelIn': {
          from: { opacity: 0, transform: `translateY(${fromBelow ? 10 : -10}px) scale(0.98)` },
          to: { opacity: 1, transform: 'none' },
        },
        '@keyframes approvalPanelFade': { from: { opacity: 0 }, to: { opacity: 1 } },
        '& > *': { animation: 'approvalPanelIn 320ms cubic-bezier(0.16, 1, 0.3, 1) both' },
        '& > :nth-of-type(2)': { animationDelay: '30ms' },
        '& > :nth-of-type(3)': { animationDelay: '60ms' },
        '@media (prefers-reduced-motion: reduce)': { '& > *': { animation: 'approvalPanelFade 120ms ease-out both' } },
        // The leaving copy holds still.
        '&[data-approval-ghost] > *': { animation: 'none' },
      }}
    >
      <Box sx={{ display: 'flex', alignItems: header ? 'flex-start' : 'center', gap: 1, pl: 2.5, pr: 1.5, pt: header ? 2.25 : 1, pb: header ? 0.5 : 0, flexShrink: 0, minHeight: 40 }}>
        {header ?? (<>
          <Typography component="p" variant="caption" color="text.secondary" sx={{ flex: 1, fontWeight: 600, letterSpacing: '0.2px' }}>
            BSV Browser
          </Typography>
          <PanelOpenButton />
        </>)}
      </Box>
      <Box ref={scrollRef} sx={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto' }}>
        <Box ref={innerRef} sx={{ px: 2.5, pt: 0.5, pb: 1 }}><InApprovalPanel.Provider value>{children}</InApprovalPanel.Provider></Box>
      </Box>
      {actions && (
        <Box sx={{ flexShrink: 0, display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 1, px: 2.5, pt: 1.5, pb: 2.5 }}>
          <InApprovalPanel.Provider value>{actions}</InApprovalPanel.Provider>
        </Box>
      )}
    </Box>
  )
}

/** "Wallet locked": Touch ID for a request that waits (main only asks when Touch ID can be used). */
function LockedCard ({ site }: { site: string }) {
  const { t } = useTranslation()
  const titleId = `${useId()}-locked`
  const [busy, setBusy] = useState(false)
  const unlock = async () => {
    if (busy) return
    setBusy(true)
    try {
      // True: the wallet opens here and the request follows in this popup. False: the lock screen opened.
      const ok = await bridge()?.unlock()
      if (!ok) setBusy(false)
    } catch { setBusy(false) }
  }
  const button = { width: '100%', minHeight: 48, borderRadius: '14px', px: 2, fontSize: '0.9375rem', textTransform: 'none' } as const
  return (
    <PanelShell
      labelledBy={titleId}
      onEscape={() => bridge()?.hidePanel()}
      busy={busy}
      actions={
        // Stacked: side by side, both labels wrap at the popup's width.
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5, width: '100%' }}>
          <Button onClick={unlock} disabled={busy} autoFocus disableElevation aria-busy={busy || undefined}
            startIcon={busy ? <CircularProgress size={16} color="inherit" aria-hidden="true" /> : <FingerPrintOutlineIcon aria-hidden="true" />}
            sx={{ ...button, fontWeight: 700, bgcolor: (th: any) => th.tokens.accent, color: (th: any) => th.tokens.textOnAccent, '&:hover': { bgcolor: (th: any) => th.tokens.accentSecondary }, '&.Mui-disabled': { bgcolor: (th: any) => th.tokens.accent, color: (th: any) => th.tokens.textOnAccent, opacity: 0.7 } }}>
            {busy ? t('approval_panel_unlocking') : t('approval_panel_unlock_touch_id')}
          </Button>
          <Button variant="text" onClick={() => bridge()?.openApp()} disabled={busy}
            sx={{ minHeight: 44, borderRadius: '14px', fontWeight: 600, color: 'text.secondary', textTransform: 'none' }}>
            {t('approval_panel_open_app')}
          </Button>
        </Box>
      }
    >
      <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'flex-start', pt: 0.5 }}>
        <Box aria-hidden="true" sx={{ width: 40, height: 40, flexShrink: 0, borderRadius: '10px', display: 'grid', placeItems: 'center', bgcolor: (th: any) => th.tokens.fillSecondary }}>
          <LockClosedOutlineIcon sx={{ fontSize: 20 }} />
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography id={titleId} component="h2" variant="h6" sx={{ fontWeight: 700 }}>{t('approval_panel_locked_title')}</Typography>
          <Typography component="p" variant="body2" color="text.secondary" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>
            {t('approval_panel_locked_body', { site })}
          </Typography>
        </Box>
      </Box>
    </PanelShell>
  )
}

/** Follows main's messages for the popup, and shows the unlock card while a request waits for it. */
export default function ApprovalPanelHost () {
  const surface = useApprovalSurface()
  useEffect(() => {
    const api = bridge()
    if (!api) return
    const offSheet = api.onUseSheet(() => moveApprovalsToSheet())
    const offLocked = api.onLocked(request => setApprovalLocked(request))
    return () => { offSheet(); offLocked() }
  }, [])
  if (!surface.locked || surface.sheets > 0) return null
  return <PanelPortal><LockedCard site={surface.locked.site} /></PanelPortal>
}
