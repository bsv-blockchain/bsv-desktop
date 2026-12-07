/**
 * A slim banner at the top of the window while there's no connection, so a payment or an app
 * request that waits isn't a surprise. When the connection comes back it says "Back online"
 * briefly, then goes. Announced politely: the status region is always in the page, and only
 * its text changes (WCAG 4.1.3).
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Box, Typography } from '@mui/material'
import { CloudOfflineOutlineIcon, CloudOutlineIcon } from '../icons'
import { BACK_ONLINE_MS, initialBannerState, nextBannerState, type BannerState } from './online'

export default function OfflineBanner() {
  const { t } = useTranslation()
  const [state, setState] = useState<BannerState>(() => initialBannerState())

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

  const offline = state === 'offline'
  const Icon = offline ? CloudOfflineOutlineIcon : CloudOutlineIcon
  return (
    <Box role="status" aria-live="polite">
      {state !== 'online' && (
        <Box sx={{
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1, px: 2.5, py: 0.75, minHeight: 36,
          bgcolor: offline ? 'text.primary' : theme => theme.tokens.surfaceSunken,
          color: offline ? 'background.default' : 'text.primary',
          animation: 'offlineBannerIn 200ms ease-out',
          '@keyframes offlineBannerIn': { from: { opacity: 0 }, to: { opacity: 1 } },
          '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
        }}>
          <Icon aria-hidden="true" sx={{ fontSize: 17, flexShrink: 0 }} />
          <Typography variant="caption" component="p" sx={{ fontWeight: 600, textWrap: 'balance', textAlign: 'center' }}>
            {offline ? t('offline_banner_message') : t('offline_banner_back_online')}
          </Typography>
        </Box>
      )}
    </Box>
  )
}
