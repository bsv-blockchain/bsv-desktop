/**
 * A slim banner while there's no connection, so a payment or an app request that waits isn't a
 * surprise. In the dashboard it sits along the bottom, just above the announcement bar (it is
 * rendered inside the bar's fixed region, so --announcement-height covers both); on the welcome
 * screen it sits at the top. "Try again" checks the connection right away (the system's own
 * online/offline events can lag): if it works, the wallet reads again. When the connection
 * comes back it says "Back online" briefly, then goes. Announced politely: the status region
 * is always in the page, and only its text changes (WCAG 4.1.3).
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Box, Button, Typography } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { CloudOfflineOutlineIcon, CloudOutlineIcon } from '../icons'
import { wocApiBase } from '../../utils/woc'
import { BACK_ONLINE_MS, checkConnection, initialBannerState, nextBannerState, type BannerState } from './online'
import { WALLET_REFRESH_EVENT } from './shortcuts'

/** How long "Still offline" shows after a failed try. */
const STILL_OFFLINE_MS = 3000

export default function OfflineBanner() {
  const { t } = useTranslation()
  const [state, setState] = useState<BannerState>(() => initialBannerState())
  const [checking, setChecking] = useState(false)
  const [stillOffline, setStillOffline] = useState(false)

  useEffect(() => {
    const update = () => setState(current => nextBannerState(current, navigator.onLine))
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    update()
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update) }
  }, [])

  useEffect(() => {
    if (state !== 'back-online') return
    const timer = window.setTimeout(() => setState(current => (current === 'back-online' ? 'online' : current)), BACK_ONLINE_MS)
    return () => window.clearTimeout(timer)
  }, [state])

  useEffect(() => {
    if (!stillOffline) return
    const timer = window.setTimeout(() => setStillOffline(false), STILL_OFFLINE_MS)
    return () => window.clearTimeout(timer)
  }, [stillOffline])

  const tryAgain = async () => {
    if (checking) return
    setChecking(true); setStillOffline(false)
    const reachable = await checkConnection(`${wocApiBase('main')}/chain/info`)
    setChecking(false)
    if (!reachable) { setStillOffline(true); return }
    setState(current => (current === 'offline' ? 'back-online' : current))
    // Read balances, payments and requests again now, rather than on the next change.
    window.dispatchEvent(new Event('balance-changed'))
    window.dispatchEvent(new CustomEvent(WALLET_REFRESH_EVENT, { detail: { path: window.location.hash.replace(/^#/, '') } }))
  }

  const offline = state === 'offline'
  const Icon = offline ? CloudOfflineOutlineIcon : CloudOutlineIcon
  const message = !offline ? t('offline_banner_back_online') : checking ? t('offline_banner_checking') : stillOffline ? t('offline_banner_still_offline') : t('offline_banner_message')
  return (
    <Box role="status" aria-live="polite">
      {state !== 'online' && (
        <Box sx={{
          display: 'flex', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', columnGap: 1.5, rowGap: 0.5, px: 2.5, py: 0.75, minHeight: 40,
          // Opaque: the sunken tint laid over the page colour, so text scrolling under it can't show through.
          background: theme => `linear-gradient(${theme.tokens.surfaceSunken}, ${theme.tokens.surfaceSunken}), ${theme.tokens.canvasBase}`,
          color: 'text.primary',
          borderTop: theme => `1px solid ${theme.tokens.hairline}`,
          animation: 'offlineBannerIn 200ms ease-out',
          '@keyframes offlineBannerIn': { from: { opacity: 0 }, to: { opacity: 1 } },
          '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
        }}>
          <Icon aria-hidden="true" sx={{ fontSize: 17, flexShrink: 0, color: offline ? 'warning.main' : 'success.main' }} />
          <Typography variant="caption" component="p" sx={{ fontWeight: 600, textWrap: 'balance', textAlign: 'center' }}>{message}</Typography>
          {offline && <Button size="small" onClick={() => void tryAgain()} disabled={checking}
            sx={{ minHeight: 28, py: 0.25, px: 1.5, borderRadius: 999, fontWeight: 600, color: 'text.primary', bgcolor: theme => theme.tokens.fillSecondary, '&:hover': { bgcolor: theme => theme.tokens.fill }, '&.Mui-disabled': { color: theme => alpha(theme.palette.text.primary, 0.5) } }}>
            {t('offline_banner_try_again')}
          </Button>}
        </Box>
      )}
    </Box>
  )
}
