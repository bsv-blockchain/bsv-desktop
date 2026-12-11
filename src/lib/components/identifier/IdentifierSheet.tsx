import { Button, Stack, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import BottomSheet from '../BottomSheet'
import { OpenOutlineIcon } from '../icons'
import { openUrl } from '../../utils/openUrl'

/** The docs page on identity keys, for "Read more". */
export const IDENTITY_DOCS_URL = 'https://bsvblockchain.com/docs/concepts/keys-identity/'

export interface IdentifierSheetProps {
  open: boolean
  onClose: () => void
  /**
   * Offer to make the wallet findable (the announcement bar's "Turn on"). Without it the sheet only
   * explains, and closes with "Got it".
   */
  onTurnOn?: () => void
  busy?: boolean
  /**
   * Whose identifier the text around it is about: the wallet's own ('yours', the default: My
   * identity, the announcement bar) or someone else's ('theirs': who to pay, a contact), which
   * explains what one is and how to get someone's.
   */
  about?: 'yours' | 'theirs'
}

/** What an identifier is (yours, or someone's); with `onTurnOn`, also what allowing payments to it does (and costs). */
export default function IdentifierSheet({ open, onClose, onTurnOn, busy = false, about = 'yours' }: IdentifierSheetProps) {
  const theirs = about === 'theirs' && !onTurnOn
  const { t } = useTranslation()
  return <BottomSheet open={open} onClose={onClose} width="xs" title={t(theirs ? 'identifier_sheet_theirs_title' : 'identifier_sheet_title')}
    actions={<Stack direction="row" gap={1} sx={{ width: '100%' }}>
      <Button size="large" variant="outlined" startIcon={<OpenOutlineIcon />} onClick={() => void openUrl(IDENTITY_DOCS_URL)} sx={{ flex: '1 1 0' }}>{t('identifier_sheet_read_more')}</Button>
      {onTurnOn
        ? <Button size="large" variant="contained" onClick={onTurnOn} disabled={busy} sx={{ flex: '1 1 0' }}>{t('home_attention_discovery_action')}</Button>
        : <Button size="large" variant="contained" onClick={onClose} sx={{ flex: '1 1 0' }}>{t('whats_new_got_it')}</Button>}
    </Stack>}>
    <Stack gap={2} sx={{ pb: 1 }}>
      {theirs ? <>
        <Typography>{t('identifier_sheet_theirs_what')}</Typography>
        <Typography color="text.secondary">{t('identifier_sheet_theirs_get')}</Typography>
        <Typography color="text.secondary">{t('identifier_sheet_theirs_why')}</Typography>
      </> : <>
        <Typography>{t('identifier_sheet_what')}</Typography>
        <Typography color="text.secondary">{t('identifier_sheet_why')}</Typography>
      </>}
      {onTurnOn && <Typography color="text.secondary">{t('identifier_sheet_allow')}</Typography>}
    </Stack>
  </BottomSheet>
}
