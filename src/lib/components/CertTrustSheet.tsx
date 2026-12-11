/**
 * Trusting the local HTTPS bridge's certificate (electron/sslCert.ts), explained before macOS asks.
 *
 * Some apps reach the wallet at https://localhost:2121, which needs the Mac to trust BSV
 * Browser's own certificate. Two asks, each leading to macOS's own prompt:
 *  - account: allow it for this macOS account (macOS asks for the login password);
 *  - admin: that didn't work, so allow it for this Mac (macOS asks for an administrator).
 * One line on why, three short reassurances, the technical detail behind "How it works", and
 * what happens next right above the button. "Not now" is always fine.
 *
 * The main process asks over 'cert-ui:ask'; the page says it can show the sheet with
 * certTrust.ready() (until then, and when locked, the main process uses a native dialog).
 */
import { useEffect, useState } from 'react'
import { Box, Button, ButtonBase, Collapse, Stack, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import BottomSheet from './BottomSheet'
import { LocalTrustArt } from './art/LocalTrustArt'
import { CheckmarkIcon, ChevronDownIcon } from './icons'

type Ask = { id: number; kind: 'account' | 'admin' }

export default function CertTrustSheet () {
  const { t } = useTranslation()
  const [ask, setAsk] = useState<Ask | null>(null)
  const [details, setDetails] = useState(false)
  const bridge = typeof window !== 'undefined' ? window.electronAPI?.certTrust : undefined

  useEffect(() => {
    if (!bridge) return
    const off = bridge.onAsk(next => { setDetails(false); setAsk(next) })
    void bridge.ready()
    return off
  }, [bridge])

  const answer = (yes: boolean) => {
    if (!ask) return
    void bridge?.answer(ask.id, yes)
    setAsk(null)
  }

  const admin = ask?.kind === 'admin'
  const points = [t('certui_pt_local'), t('certui_pt_web'), admin ? t('certui_pt_password') : t('certui_pt_undo')]

  return (
    <BottomSheet open={!!ask} onClose={() => answer(false)} width="sm"
      hero={<Box sx={{ display: 'flex', justifyContent: 'center', pt: 3.5, pb: 0.5 }}><LocalTrustArt /></Box>}
      title={admin ? t('certui_admin_title') : t('certui_account_title')}
      description={admin ? t('certui_admin_lead') : t('certui_account_lead')}
      actions={<Stack gap={1.25} sx={{ width: '100%' }}>
        <Typography variant="caption" color="text.secondary" sx={{ textAlign: 'center' }}>{admin ? t('certui_admin_next') : t('certui_account_next')}</Typography>
        <Stack direction="row" gap={1.5}>
          <Button variant="outlined" size="large" sx={{ flex: 1 }} onClick={() => answer(false)}>{t('certui_not_now')}</Button>
          <Button variant="contained" size="large" sx={{ flex: 1 }} onClick={() => answer(true)} autoFocus>{admin ? t('certui_admin_yes') : t('certui_account_yes')}</Button>
        </Stack>
      </Stack>}>
      <Stack component="ul" gap={1} sx={{ listStyle: 'none', m: 0, p: 0, mx: 'auto', width: 'fit-content', maxWidth: '100%' }}>
        {points.map(point => (
          <Stack component="li" key={point} direction="row" gap={1.25} alignItems="center">
            <Box aria-hidden sx={{ width: 22, height: 22, flexShrink: 0, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: 'text.primary', color: 'background.paper' }}><CheckmarkIcon sx={{ fontSize: 14 }} /></Box>
            <Typography variant="body1">{point}</Typography>
          </Stack>
        ))}
      </Stack>

      <Box sx={{ mt: 2.5, textAlign: 'center' }}>
        <ButtonBase onClick={() => setDetails(open => !open)} aria-expanded={details} aria-controls="cert-details"
          sx={{ gap: 0.5, px: 1, py: 0.5, borderRadius: 2, color: 'text.secondary', typography: 'body2', fontWeight: 600, '&:hover': { color: 'text.primary' } }}>
          {t('certui_details')}
          <ChevronDownIcon sx={{ fontSize: 16, transition: 'transform 200ms', transform: details ? 'rotate(180deg)' : 'none' }} />
        </ButtonBase>
        <Collapse in={details} id="cert-details">
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1, textAlign: 'left', textWrap: 'pretty', bgcolor: theme => theme.tokens.fillTertiary, borderRadius: 3, px: 2, py: 1.5 }}>
            {t('certui_details_body')}
          </Typography>
        </Collapse>
      </Box>
    </BottomSheet>
  )
}
