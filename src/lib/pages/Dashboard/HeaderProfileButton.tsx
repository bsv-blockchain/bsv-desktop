/**
 * The open profile in the dashboard header: its avatar (in its colour) and name. Clicking opens the
 * profiles sheet (Menu.tsx, through OPEN_WALLET_PROFILES_EVENT). On narrow windows only the avatar
 * shows; the button keeps the name as its accessible name.
 */
import { Box, ButtonBase, Tooltip, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'

import WalletAvatar from '../../components/WalletAvatar'
import { ChevronDownIcon } from '../../components/icons'
import { OPEN_WALLET_PROFILES_EVENT } from '../../navigation/sidebarState'

export default function HeaderProfileButton({ name, identityKey, compact }: { name: string; identityKey?: string; compact?: boolean }) {
  const { t } = useTranslation()
  return <Tooltip title={t('wallet_settings_switch_profile')}>
    {/* Named "<profile>, switch profile": it starts with the visible name (WCAG 2.5.3). */}
    <ButtonBase data-tour="header-profile" aria-haspopup="dialog" aria-label={t('profx_header_label', { name })} onClick={() => window.dispatchEvent(new CustomEvent(OPEN_WALLET_PROFILES_EVENT))}
      sx={{ minWidth: 0, maxWidth: compact ? 'none' : 220, minHeight: 36, pl: 0.5, pr: compact ? 0.5 : 1, gap: 1, borderRadius: 999, color: 'text.primary', border: '1px solid', borderColor: 'divider', transition: 'background-color 120ms ease',
        '&:hover': { bgcolor: theme => theme.tokens.fillTertiary }, '&.Mui-focusVisible': { outline: '2px solid', outlineColor: theme => theme.tokens.focusRing, outlineOffset: 2 } }}>
      <WalletAvatar name={name} identityKey={identityKey} size={26} />
      {!compact && <>
        <Typography component="span" variant="body2" noWrap sx={{ fontWeight: 600, minWidth: 0 }}>{name}</Typography>
        <Box component="span" aria-hidden="true" sx={{ display: 'flex', color: 'text.secondary' }}><ChevronDownIcon sx={{ fontSize: 14 }} /></Box>
      </>}
    </ButtonBase>
  </Tooltip>
}
