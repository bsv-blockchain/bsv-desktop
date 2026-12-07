/**
 * The announcement bar: a full-width, full-contrast strip along the bottom of the window (white in
 * dark mode, black in light) for the few things that need doing: payments waiting, backing up,
 * turning on auto-lock. One at a time, centred, with its one action; "1 of 3 ‹ ›" to browse and
 * × to hide one. The page and the sidebar end above it, and toasts sit above it.
 *
 * The bar's height is published as the CSS variable --announcement-height: the sidebar, the page's
 * bottom padding and the toasts' offset use it. Items come from homeAttention (pages/Dashboard/home/homeState.ts).
 */
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link as RouterLink, useLocation } from 'react-router-dom'
import { Box, Button, Collapse, IconButton, Stack, Typography } from '@mui/material'
import { alpha, type Theme } from '@mui/material/styles'
import { useTranslation } from 'react-i18next'
import { WalletContext } from '../../WalletContext'
import { usePaymentsWaiting } from './usePaymentsWaiting'
import { AUTO_LOCK_CHANGED_EVENT, readAutoLockMinutes, writeAutoLockMinutes } from './autoLock'
import { getWalletBackupTime } from '../../services/walletCheck/backupMarker'
import { isTryOutWallet } from '../../services/walletCheck/tryOutMarker'
import { loadAccountBalance } from '../../utils/loadAccountBalance'
import { AUTO_LOCK_DISMISSED_KEY, DISCOVERY_DISMISSED_KEY, homeAttention, readFlag, writeFlag, type AttentionId, type AttentionItem } from '../../pages/Dashboard/home/homeState'
import { toast } from '../../utils/toast'
import { CashOutlineIcon, ChevronBackIcon, ChevronForwardIcon, CloseIcon, LockClosedOutlineIcon, OpenOutlineIcon, SearchIcon, ShieldCheckmarkOutlineIcon } from '../icons'
import { beginUserWalletOperation } from '../../services/httpBridgeSession'
import BottomSheet from '../BottomSheet'
import LeaveTryOutDialog from '../LeaveTryOutDialog'
import TryOutBackupSheet from '../tryout/TryOutBackupSheet'
import { openUrl } from '../../utils/openUrl'
import OfflineBanner from './OfflineBanner'

const ICONS: Record<AttentionId, typeof CashOutlineIcon> = { payments: CashOutlineIcon, backup: ShieldCheckmarkOutlineIcon, discovery: SearchIcon, 'auto-lock': LockClosedOutlineIcon }
/** The auto-lock the bar turns on in one click, as Settings recommends. */
const RECOMMENDED_MINUTES = 15
const SNOOZE_KEY = 'announcementSnoozed'
export const ANNOUNCEMENT_HEIGHT_VAR = '--announcement-height'

const readSnoozed = (): AttentionId[] => { try { return JSON.parse(sessionStorage.getItem(SNOOZE_KEY) || '[]') } catch { return [] } }
const writeSnoozed = (ids: AttentionId[]) => { try { sessionStorage.setItem(SNOOZE_KEY, JSON.stringify(ids)) } catch { /* lasts until reload */ } }

/** Ink and paper swapped: the bar is drawn in the page's text colour, its text in the page colour. */
const ink = (theme: Theme) => theme.palette.text.primary
const paper = (theme: Theme) => theme.palette.background.default
const onBar = {
  color: paper,
  '&:hover': { bgcolor: (theme: Theme) => alpha(paper(theme), 0.12) },
  // The usual blue ring can vanish on a white bar: the page colour always contrasts here.
  '&.Mui-focusVisible, &:focus-visible': { outline: '2px solid', outlineColor: paper, outlineOffset: 2 },
} as const

export default function AnnouncementBar() {
  const { t } = useTranslation()
  const { activeProfile, useMessageBox, messageBoxUrl, isHostAnointed, anointCurrentHost, anointmentLoading, switchingNetwork, managers, adminOriginator } = useContext(WalletContext)
  const [discoveryDismissed, setDiscoveryDismissed] = useState(() => readFlag(DISCOVERY_DISMISSED_KEY))
  const [busy, setBusy] = useState(false)
  const [learnOpen, setLearnOpen] = useState(false)
  const [leaveOpen, setLeaveOpen] = useState(false)
  const [keepOpen, setKeepOpen] = useState(false)
  const { pathname } = useLocation()
  const paymentsWaiting = usePaymentsWaiting()
  const [autoLockMinutes, setAutoLockMinutes] = useState(() => readAutoLockMinutes())
  const [autoLockDismissed, setAutoLockDismissed] = useState(() => readFlag(AUTO_LOCK_DISMISSED_KEY))
  const [snoozed, setSnoozed] = useState<AttentionId[]>(readSnoozed)
  const [index, setIndex] = useState(0)

  useEffect(() => {
    const changed = () => setAutoLockMinutes(readAutoLockMinutes())
    window.addEventListener(AUTO_LOCK_CHANGED_EVENT, changed)
    return () => window.removeEventListener(AUTO_LOCK_CHANGED_EVENT, changed)
  }, [])

  // A try-out wallet not yet backed up: does it hold money? (Then the reminder turns urgent.)
  const backedUpAt = activeProfile?.id ? getWalletBackupTime(activeProfile.id) : null
  const tryOut = !backedUpAt && isTryOutWallet(activeProfile?.id)
  const [hasFunds, setHasFunds] = useState(false)
  useEffect(() => {
    const wallet = managers.permissionsManager
    if (!tryOut || !wallet) { setHasFunds(false); return }
    let alive = true
    const read = () => { void loadAccountBalance(wallet, adminOriginator).then(amount => { if (alive) setHasFunds((amount ?? 0) > 0) }).catch(() => {}) }
    read()
    window.addEventListener('balance-changed', read)
    return () => { alive = false; window.removeEventListener('balance-changed', read) }
  }, [tryOut, managers.permissionsManager, adminOriginator])

  // Backing up happens on another page: read it again whenever the page changes.
  const items = useMemo(() => homeAttention({
    // On Payments, its own status line already shows what's waiting.
    paymentsWaiting: pathname.startsWith('/dashboard/payments') ? 0 : paymentsWaiting,
    backedUpAt: activeProfile?.id ? getWalletBackupTime(activeProfile.id) : null,
    autoLockMinutes,
    autoLockDismissed,
    // Opt-in only: it publishes a public record and costs a network fee, so it is suggested, never done for you.
    discoveryOff: !!useMessageBox && !!messageBoxUrl && !isHostAnointed && !anointmentLoading,
    discoveryDismissed,
    tryOut,
    hasFunds,
  }).filter(item => !snoozed.includes(item.id)), [pathname, paymentsWaiting, activeProfile?.id, autoLockMinutes, autoLockDismissed, snoozed, useMessageBox, messageBoxUrl, isHostAnointed, anointmentLoading, discoveryDismissed, tryOut, hasFunds])

  const current: AttentionItem | undefined = items[Math.min(index, items.length - 1)]
  useEffect(() => { if (index > items.length - 1) setIndex(Math.max(0, items.length - 1)) }, [items.length, index])

  // Tell the sidebar how far down the page starts.
  const bar = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const root = document.documentElement
    const element = bar.current
    if (!element) return
    const publish = () => root.style.setProperty(ANNOUNCEMENT_HEIGHT_VAR, `${element.getBoundingClientRect().height}px`)
    publish()
    const observer = new ResizeObserver(publish)
    observer.observe(element)
    return () => { observer.disconnect(); root.style.setProperty(ANNOUNCEMENT_HEIGHT_VAR, '0px') }
  }, [])

  const hide = (id: AttentionId) => {
    if (id === 'auto-lock') { writeFlag(AUTO_LOCK_DISMISSED_KEY, true); setAutoLockDismissed(true); return }
    if (id === 'discovery') { writeFlag(DISCOVERY_DISMISSED_KEY, true); setDiscoveryDismissed(true); return }
    const next = [...snoozed, id]; writeSnoozed(next); setSnoozed(next)
  }
  const turnOnAutoLock = () => {
    writeAutoLockMinutes(RECOMMENDED_MINUTES)
    toast.success(t('settings_v2_auto_lock_on_toast'))
  }

  const turnOnDiscovery = async () => {
    if (busy) return
    setBusy(true)
    let release: (() => void) | undefined
    try { release = beginUserWalletOperation(); await anointCurrentHost(); toast.success(t('home_attention_discovery_done')) }
    catch (error) { toast.error((error as Error).message || t('home_attention_discovery_failed')) }
    finally { release?.(); setBusy(false) }
  }

  const Icon = current ? ICONS[current.id] : null
  return <Box ref={bar} component="section" aria-label={t('announcement_region')} sx={{ position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: theme => theme.zIndex.drawer + 1 }}>
    {/* No connection: just above the bar's own item (or alone at the bottom when there is none). */}
    <OfflineBanner />
    <Collapse in={!!current} unmountOnExit={false}>
      <Box sx={{ bgcolor: ink, color: paper, px: { xs: 2, sm: 3 }, py: 1, display: 'grid', gridTemplateColumns: { xs: '1fr auto', md: '1fr auto 1fr' }, alignItems: 'center', gap: 1.5, minHeight: 48 }}>
        <Box sx={{ display: { xs: 'none', md: 'block' } }} />
        {current && Icon && <Stack key={current.id} direction="row" alignItems="center" justifyContent={{ xs: 'flex-start', md: 'center' }} gap={1.5} flexWrap="wrap"
          sx={{ minWidth: 0, animation: 'announcementIn 220ms ease-out', '@keyframes announcementIn': { from: { opacity: 0, transform: 'translateY(4px)' }, to: { opacity: 1, transform: 'none' } } }}>
          <Icon aria-hidden="true" sx={{ fontSize: 18 }} />
          <Typography variant="body2" sx={{ fontWeight: 500, color: 'inherit' }}>{t(current.labelKey, current.values)}</Typography>
          {current.id === 'auto-lock'
            ? <Button size="small" onClick={turnOnAutoLock} sx={announcementAction}>{t(current.actionKey)}</Button>
            : current.id === 'discovery'
            ? <>
              <Button size="small" onClick={() => void turnOnDiscovery()} disabled={busy || switchingNetwork} sx={announcementAction}>{busy ? t('home_attention_discovery_busy') : t(current.actionKey)}</Button>
              <Button size="small" onClick={() => setLearnOpen(true)} aria-haspopup="dialog" sx={learnMore}>{t('home_attention_learn_more')}</Button>
            </>
            : current.labelKey.startsWith('home_attention_tryout')
            // A try-out wallet: make it yours (back it up), or start over at the welcome screen.
            ? <>
              <Button size="small" onClick={() => setKeepOpen(true)} aria-haspopup="dialog" sx={announcementAction}>{t(current.actionKey)}</Button>
              <Button size="small" onClick={() => setLeaveOpen(true)} aria-haspopup="dialog" sx={learnMore}>{t('tryout_start_over_title')}</Button>
            </>
            : <Button size="small" component={RouterLink} to={current.to} sx={announcementAction}>{t(current.actionKey)}</Button>}
        </Stack>}
        <Stack direction="row" alignItems="center" justifyContent="flex-end" gap={0.25}>
          {items.length > 1 && <>
            <IconButton size="small" aria-label={t('announcement_previous')} onClick={() => setIndex(i => (i - 1 + items.length) % items.length)} sx={onBar}><ChevronBackIcon sx={{ fontSize: 16 }} /></IconButton>
            <Typography variant="caption" aria-live="polite" sx={{ fontVariantNumeric: 'tabular-nums', minWidth: 36, textAlign: 'center', color: 'inherit', opacity: 0.75 }}>{t('announcement_position', { n: Math.min(index, items.length - 1) + 1, total: items.length })}</Typography>
            <IconButton size="small" aria-label={t('announcement_next')} onClick={() => setIndex(i => (i + 1) % items.length)} sx={onBar}><ChevronForwardIcon sx={{ fontSize: 16 }} /></IconButton>
          </>}
          {current && <IconButton size="small" aria-label={current.dismissible ? t('home_attention_not_now') : t('announcement_hide')} title={current.dismissible ? t('home_attention_not_now') : t('announcement_hide')} onClick={() => hide(current.id)} sx={{ ...onBar, ml: 0.5 }}><CloseIcon sx={{ fontSize: 16 }} /></IconButton>}
        </Stack>
      </Box>
    </Collapse>
    <IdentifierSheet open={learnOpen} onClose={() => setLearnOpen(false)} busy={busy || switchingNetwork} onTurnOn={() => { setLearnOpen(false); void turnOnDiscovery() }} />
    <LeaveTryOutDialog open={leaveOpen} onClose={() => setLeaveOpen(false)} onKeep={() => setKeepOpen(true)} />
    <TryOutBackupSheet open={keepOpen} onClose={() => setKeepOpen(false)} />
  </Box>
}

/** The docs page on identity keys, for "Read more". */
export const IDENTITY_DOCS_URL = 'https://bsvblockchain.com/docs/concepts/keys-identity/'

/** "Learn more" from the bar: what an identifier is, and what allowing payments to it does (and costs). */
function IdentifierSheet({ open, onClose, onTurnOn, busy }: { open: boolean; onClose: () => void; onTurnOn: () => void; busy: boolean }) {
  const { t } = useTranslation()
  return <BottomSheet open={open} onClose={onClose} width="xs" title={t('identifier_sheet_title')}
    actions={<Stack direction="row" gap={1} sx={{ width: '100%' }}>
      <Button size="large" variant="outlined" startIcon={<OpenOutlineIcon />} onClick={() => void openUrl(IDENTITY_DOCS_URL)} sx={{ flex: '1 1 0' }}>{t('identifier_sheet_read_more')}</Button>
      <Button size="large" variant="contained" onClick={onTurnOn} disabled={busy} sx={{ flex: '1 1 0' }}>{t('home_attention_discovery_action')}</Button>
    </Stack>}>
    <Stack gap={2} sx={{ pb: 1 }}>
      <Typography>{t('identifier_sheet_what')}</Typography>
      <Typography color="text.secondary">{t('identifier_sheet_why')}</Typography>
      <Typography color="text.secondary">{t('identifier_sheet_allow')}</Typography>
    </Stack>
  </BottomSheet>
}

/** "Learn more" beside the action: a quiet underlined link in the bar's ink. */
const learnMore = {
  color: paper, px: 1, minHeight: 30, py: 0.25, fontWeight: 500, textDecoration: 'underline', textUnderlineOffset: '0.2em',
  '&:hover': { bgcolor: (theme: Theme) => alpha(paper(theme), 0.12), textDecoration: 'underline' },
  '&.Mui-focusVisible, &:focus-visible': { outline: '2px solid', outlineColor: paper, outlineOffset: 2 },
} as const

/** The bar's one action: the page colour as a pill on the inverted bar. */
const announcementAction = {
  ml: 0.5, px: 1.75, minHeight: 30, py: 0.25, borderRadius: 999, fontWeight: 600,
  bgcolor: paper, color: ink,
  '&:hover': { bgcolor: (theme: Theme) => alpha(paper(theme), 0.88) },
  '&.Mui-focusVisible, &:focus-visible': { outline: '2px solid', outlineColor: paper, outlineOffset: 2 },
} as const

