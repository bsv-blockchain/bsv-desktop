/**
 * "See what to check", from a copy that couldn't connect (Copy to phone, Copy from phone): what
 * usually keeps a phone and this computer apart, in the order worth checking. The same list as
 * the phone's (bsv-browser components/walletCopy/CopyHelpSheet.tsx), from this computer's side.
 */
import { Box, Button, Stack, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import BottomSheet from '../BottomSheet'
import { CafeOutlineIcon, GlobeOutlineIcon, LaptopOutlineIcon, QrCodeOutlineIcon, RefreshOutlineIcon, ShieldCheckmarkOutlineIcon, WifiOutlineIcon } from '../icons'

type Pane = 'local-network' | 'firewall'
type Os = 'mac' | 'windows' | 'linux'
const OS: Os = typeof navigator === 'undefined' ? 'mac' : /Mac/i.test(navigator.platform) ? 'mac' : /Win/i.test(navigator.platform) ? 'windows' : 'linux'

/** Each tip, the systems it applies to, and the settings pane its button opens (if any). */
const TIPS: ReadonlyArray<{ key: string, Icon: typeof WifiOutlineIcon, on?: Os[], pane?: Pane }> = [
  { key: 'wifi', Icon: WifiOutlineIcon },
  { key: 'mac_local', Icon: LaptopOutlineIcon, on: ['mac'], pane: 'local-network' },
  { key: 'local', Icon: ShieldCheckmarkOutlineIcon },
  { key: 'vpn', Icon: GlobeOutlineIcon },
  { key: 'firewall', Icon: LaptopOutlineIcon, pane: 'firewall' },
  { key: 'code', Icon: QrCodeOutlineIcon },
  { key: 'public', Icon: CafeOutlineIcon },
  { key: 'update', Icon: RefreshOutlineIcon },
]

export default function CopyHelpSheet ({ open, onClose, onTryAgain }: { open: boolean, onClose: () => void, onTryAgain?: () => void }) {
  const { t } = useTranslation()
  return (
    <BottomSheet open={open} onClose={onClose} title={t('copy_help_title')} description={t('copy_help_desc')} width="sm"
      actions={onTryAgain ? <Button variant="contained" size="large" fullWidth onClick={() => { onClose(); onTryAgain() }}>{t('copy_try_again')}</Button> : undefined}>
      <Stack component="ol" gap={2.25} sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {TIPS.filter(tip => !tip.on || tip.on.includes(OS)).map(({ key, Icon, pane }) => (
          <Stack component="li" key={key} direction="row" gap={1.75} alignItems="flex-start">
            <Box aria-hidden sx={{ width: 36, height: 36, flexShrink: 0, borderRadius: 2.25, display: 'grid', placeItems: 'center', bgcolor: theme => theme.tokens.fillTertiary }}>
              <Icon sx={{ fontSize: 18 }} />
            </Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="subtitle1" component="h3">{t(`copy_help_${key}_title`)}</Typography>
              <Typography variant="body2" color="text.secondary">{t(`copy_help_${key}_body`)}</Typography>
              {pane && OS !== 'linux' && window.electronAPI?.system && <Button size="small" onClick={() => void window.electronAPI?.system?.openSettings(pane)} sx={{ mt: 0.5, ml: -1, fontWeight: 600 }}>{t(pane === 'local-network' ? 'copy_help_open_local' : 'copy_help_open_firewall')}</Button>}
            </Box>
          </Stack>
        ))}
      </Stack>
    </BottomSheet>
  )
}
