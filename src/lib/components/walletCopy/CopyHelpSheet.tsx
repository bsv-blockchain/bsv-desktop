/**
 * "See what to check", from a copy that couldn't connect (Copy to phone, Copy from phone): what
 * usually keeps a phone and this computer apart, in the order worth checking. The same list as
 * the phone's (bsv-browser components/walletCopy/CopyHelpSheet.tsx), from this computer's side.
 */
import { Box, Button, Stack, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import BottomSheet from '../BottomSheet'
import { CafeOutlineIcon, GlobeOutlineIcon, LaptopOutlineIcon, QrCodeOutlineIcon, RefreshOutlineIcon, ShieldCheckmarkOutlineIcon, WifiOutlineIcon } from '../icons'

const TIPS = [
  { key: 'wifi', Icon: WifiOutlineIcon },
  { key: 'local', Icon: ShieldCheckmarkOutlineIcon },
  { key: 'vpn', Icon: GlobeOutlineIcon },
  { key: 'firewall', Icon: LaptopOutlineIcon },
  { key: 'code', Icon: QrCodeOutlineIcon },
  { key: 'public', Icon: CafeOutlineIcon },
  { key: 'update', Icon: RefreshOutlineIcon },
] as const

export default function CopyHelpSheet ({ open, onClose, onTryAgain }: { open: boolean, onClose: () => void, onTryAgain?: () => void }) {
  const { t } = useTranslation()
  return (
    <BottomSheet open={open} onClose={onClose} title={t('copy_help_title')} description={t('copy_help_desc')} width="sm"
      actions={onTryAgain ? <Button variant="contained" size="large" fullWidth onClick={() => { onClose(); onTryAgain() }}>{t('copy_try_again')}</Button> : undefined}>
      <Stack component="ol" gap={2.25} sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {TIPS.map(({ key, Icon }) => (
          <Stack component="li" key={key} direction="row" gap={1.75} alignItems="flex-start">
            <Box aria-hidden sx={{ width: 36, height: 36, flexShrink: 0, borderRadius: 2.25, display: 'grid', placeItems: 'center', bgcolor: theme => theme.tokens.fillTertiary }}>
              <Icon sx={{ fontSize: 18 }} />
            </Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="subtitle1" component="h3">{t(`copy_help_${key}_title`)}</Typography>
              <Typography variant="body2" color="text.secondary">{t(`copy_help_${key}_body`)}</Typography>
            </Box>
          </Stack>
        ))}
      </Stack>
    </BottomSheet>
  )
}
