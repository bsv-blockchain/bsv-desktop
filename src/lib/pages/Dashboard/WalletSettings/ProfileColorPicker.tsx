/**
 * Wallet settings → Profile colour: eight swatches as a radio group (native radios, so arrow keys
 * move between them and the choice is announced). The choice is kept on this computer
 * (services/walletColors.ts); every avatar of this profile follows at once.
 */
import { Box, Typography } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'

import { useProfileColor } from '../../../components/WalletAvatar'
import { CheckmarkIcon } from '../../../components/icons'
import { PROFILE_COLORS, PROFILE_COLOR_IDS, textOnProfileColor, writeProfileColor, type ProfileColorId } from '../../../services/walletColors'

export default function ProfileColorPicker({ identityKey }: { identityKey: string }) {
  const { t } = useTranslation()
  const current = useProfileColor(identityKey)
  const name = `profile-color-${identityKey.slice(0, 16)}`
  return <Box component="fieldset" aria-describedby="profile-color-hint" sx={{ m: 0, border: 0, borderTop: '1px solid', borderColor: 'divider', px: 3, py: 2, display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, alignItems: { xs: 'flex-start', sm: 'center' }, gap: { xs: 1.5, sm: 3 } }}>
    <Box sx={{ flex: 1, minWidth: 0 }}>
      <Typography component="legend" variant="body2" sx={{ fontWeight: 600, p: 0, float: 'left', width: '100%' }}>{t('profx_color_title')}</Typography>
      <Typography id="profile-color-hint" variant="caption" color="text.secondary" sx={{ display: 'block', clear: 'both' }}>{t('profx_color_hint')}</Typography>
    </Box>
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
      {PROFILE_COLOR_IDS.map((id: ProfileColorId) => {
        const selected = current === id
        return <Box component="label" key={id} title={t(`profx_color_${id}`)} sx={{ position: 'relative', display: 'inline-flex', cursor: 'pointer', borderRadius: '50%' }}>
          <Box component="input" type="radio" name={name} value={id} checked={selected} onChange={() => writeProfileColor(identityKey, id)}
            sx={{ ...visuallyHidden, '&:focus-visible + span': { outline: '2px solid', outlineColor: theme => theme.tokens.focusRing, outlineOffset: 3 } }} />
          <Box component="span" sx={{ width: 32, height: 32, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: PROFILE_COLORS[id], color: textOnProfileColor(id),
            // The chosen one: a ring in the text colour, as well as its check (not colour alone, WCAG 1.4.1).
            boxShadow: theme => selected ? `0 0 0 2px ${theme.palette.background.paper}, 0 0 0 4px ${theme.palette.text.primary}` : 'none',
            transition: 'transform 120ms ease', '&:hover': { transform: 'scale(1.08)' }, '@media (prefers-reduced-motion: reduce)': { transition: 'none', '&:hover': { transform: 'none' } } }}>
            {selected && <CheckmarkIcon aria-hidden="true" sx={{ fontSize: 18 }} />}
          </Box>
          <Box component="span" sx={visuallyHidden}>{t(`profx_color_${id}`)}</Box>
        </Box>
      })}
    </Box>
  </Box>
}
