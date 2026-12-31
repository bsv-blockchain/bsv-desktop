/**
 * "This is you": the wallet's avatar and name, its identity key (short, copy, QR to scan), one
 * plain line on what the key is, and whether people can find this wallet by it (with the same
 * "Make findable" step as the announcement bar). The privileged key, for the few who need it, sits
 * in a disclosure underneath.
 */
import { useContext, useState } from 'react'
import { Box, Button, Paper, Stack, Typography } from '@mui/material'
import { useTranslation, Trans } from 'react-i18next'
import IdentifierTerm from '../../../components/identifier/IdentifierTerm'
import { QRCodeSVG } from 'qrcode.react'

import BottomSheet from '../../../components/BottomSheet'
import CopyButton from '../../../components/CopyButton'
import WalletAvatar from '../../../components/WalletAvatar'
import { SkeletonBlock, SkeletonRegion } from '../../../components/Skeleton'
import { CheckmarkCircleIcon, QrCodeOutlineIcon, SearchIcon } from '../../../components/icons'
import { beginUserWalletOperation } from '../../../services/httpBridgeSession'
import { toast } from '../../../utils/toast'
import { WalletContext } from '../../../WalletContext'

const short = (key: string) => `${key.slice(0, 10)}…${key.slice(-8)}`

export default function YouCard({ identityKey }: { identityKey: string }) {
  const { t } = useTranslation()
  const { activeProfile, useMessageBox, messageBoxUrl, isHostAnointed, registrationPending, checkAnointmentStatus, anointCurrentHost, anointmentLoading } = useContext(WalletContext)
  const [qr, setQr] = useState(false)
  const [busy, setBusy] = useState(false)
  const ready = !!identityKey && identityKey !== '...'
  const name = activeProfile?.name || t('home_my_wallet')
  const discoverable = useMessageBox && !!messageBoxUrl

  const makeFindable = async () => {
    setBusy(true)
    let release: (() => void) | undefined
    try {
      release = beginUserWalletOperation()
      if (registrationPending) return await checkAnointmentStatus()
      await anointCurrentHost()
      toast.success(t('home_attention_discovery_done'))
    }
    catch (error) { toast.error((error as Error).message || t('home_attention_discovery_failed')) }
    finally { release?.(); setBusy(false) }
  }

  return <Paper component="section" aria-labelledby="identity-you-name" elevation={0} sx={{ p: 3, borderRadius: 4, bgcolor: 'background.paper', mb: 3 }}>
    <Stack direction={{ xs: 'column', sm: 'row' }} gap={2.5} alignItems={{ sm: 'center' }}>
      <Stack direction="row" gap={2} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
        <WalletAvatar name={name} size={56} />
        <Box sx={{ minWidth: 0 }}>
          <Typography id="identity-you-name" variant="h4" component="h2" noWrap>{name}</Typography>
          {ready
            ? <Stack direction="row" alignItems="center" gap={0.25}>
                <Typography variant="body2" color="text.secondary" title={identityKey} sx={{ fontFamily: theme => theme.fonts.mono }}>{short(identityKey)}</Typography>
                <CopyButton value={identityKey} label={t('a11y_identity_copy_everyday_key')} copiedMessage={t('home_identity_copied')} />
              </Stack>
            : <SkeletonRegion label={t('identity_loading_key')} sx={{ mt: 0.75 }}><SkeletonBlock width={200} height={14} /></SkeletonRegion>}
        </Box>
      </Stack>
      <Button disabled={!ready} startIcon={<QrCodeOutlineIcon />} onClick={() => setQr(true)} sx={{ alignSelf: { xs: 'flex-start', sm: 'center' }, borderRadius: 999, px: 2, color: 'text.primary', bgcolor: theme => theme.tokens.fillSecondary, '&:hover': { bgcolor: theme => theme.tokens.fill } }}>{t('identity_show_qr')}</Button>
    </Stack>

    <Typography variant="body2" color="text.secondary" sx={{ mt: 2, maxWidth: '64ch', textWrap: 'pretty' }}><Trans i18nKey="identity_key_explained" components={{ id: <IdentifierTerm /> }} /></Typography>

    {/* Whether people can find this wallet by its key (only with a message box to receive at). */}
    {discoverable && <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1.5} sx={{ mt: 2, px: 2, py: 1.25, borderRadius: 3, bgcolor: theme => theme.tokens.fillTertiary }}>
      {isHostAnointed ? <CheckmarkCircleIcon aria-hidden="true" sx={{ fontSize: 22, color: theme => theme.tokens.success }} /> : <SearchIcon aria-hidden="true" sx={{ fontSize: 20, color: 'text.secondary' }} />}
      <Box sx={{ flex: '1 1 11rem', minWidth: 0, overflowWrap: 'anywhere' }}>
        <Typography variant="subtitle2">{isHostAnointed ? t('msgbox_anointed') : registrationPending ? t('activity_v2_filter_pending') : t('msgbox_not_anointed')}</Typography>
        <Typography variant="caption" color="text.secondary">{registrationPending ? t('msgbox_registration_pending') : <Trans i18nKey={isHostAnointed ? 'identity_findable_on' : 'identity_findable_off'} components={{ id: <IdentifierTerm /> }} />}</Typography>
      </Box>
      {!isHostAnointed && <Button size="small" variant="contained" disabled={busy || anointmentLoading} onClick={() => void makeFindable()} sx={{ borderRadius: 999, px: 2, ml: 'auto', minHeight: 44 }}>{registrationPending ? t('header_refresh') : busy || anointmentLoading ? t('msgbox_anointing') : t('msgbox_anoint_button')}</Button>}
    </Stack>}

    <BottomSheet open={qr} onClose={() => setQr(false)} width="xs" title={t('identity_qr_title')} description={t('identity_qr_body')}>
      <Stack alignItems="center" gap={2} sx={{ pb: 1 }}>
        {/* QR codes stay dark on a white tile in both modes so they scan. */}
        <Box sx={{ p: 2, bgcolor: '#fff', borderRadius: 3 }}><QRCodeSVG value={identityKey} size={220} level="M" marginSize={1} role="img" aria-label={t('identity_qr_title')} /></Box>
        <Stack direction="row" alignItems="center" gap={0.5}>
          <Typography variant="caption" color="text.secondary" sx={{ fontFamily: theme => theme.fonts.mono }}>{short(identityKey)}</Typography>
          <CopyButton value={identityKey} label={t('a11y_identity_copy_everyday_key')} copiedMessage={t('home_identity_copied')} />
        </Stack>
      </Stack>
    </BottomSheet>
  </Paper>
}
