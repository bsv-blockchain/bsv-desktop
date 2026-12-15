import React, { type ReactNode, type Ref } from 'react'
import { Box, ButtonBase, IconButton, Stack, Typography } from '@mui/material'
import { alpha, type Theme } from '@mui/material/styles'
import { useTranslation } from 'react-i18next'
import AmountDisplay from '../../../../components/AmountDisplay'
import SigilFace from '../../../../components/sigil/SigilFace'
import { CloseIcon } from '../../../../components/icons'
import { shortRecipient } from '../../Contacts/contactsModel'
import { tonal } from '../groupStyles'
import { relativeTime, type WhoRow } from '../payStepsModel'
import StepHeader from './StepHeader'

const label = (row: WhoRow) => row.name || shortRecipient(row.recipient)
const focusRing = (theme: Theme) => ({ outline: '2px solid', outlineColor: theme.tokens.focusRing, outlineOffset: -2 })
/** A person in a list: the whole row is the button. */
const rowButton = (theme: Theme) => ({
  width: '100%', justifyContent: 'flex-start', textAlign: 'left', gap: 1.5, px: 1.25, py: 1, borderRadius: 2.5,
  '&:hover': { bgcolor: alpha(theme.palette.text.primary, 0.04) },
  '&:active': { bgcolor: alpha(theme.palette.text.primary, 0.08) },
  '&.Mui-focusVisible': focusRing(theme),
})
const listReset = { listStyle: 'none', m: 0, p: 0 } as const

function ListHead({ id, title, aside }: { id: string; title: string; aside?: string }) {
  return <Box sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 2, mb: 0.75, px: 0.5 }}>
    <Typography id={id} variant="subtitle2" component="h3">{title}</Typography>
    {aside && <Typography variant="caption" color="text.secondary">{aside}</Typography>}
  </Box>
}

/**
 * Step 1, Who: the search field (the page's own, with its identity search), Scan and Paste, what
 * was typed or pasted with its warnings (`chosen`), then everyone this wallet knows as a visible
 * list: favourites as faces, recent people with their last amount, then contacts. Choosing someone
 * from a list goes straight on (onPick).
 */
export default function PayWho({ headingRef, notice, search, offer, chosen, lists, onPick, onForget, pasteProblem, now, step, total }: {
  headingRef: Ref<HTMLHeadingElement>
  /** said before anything is filled in (an empty wallet, with Get paid) */
  notice?: ReactNode
  /** the recipient field */
  search: ReactNode
  /** the clipboard offer under the field, if any */
  offer?: ReactNode
  /** the recipient typed, pasted or scanned, with its warnings and Continue */
  chosen?: ReactNode
  lists: { favourites: WhoRow[]; recents: WhoRow[]; contacts: WhoRow[] }
  onPick: (row: WhoRow) => void
  onForget: (row: WhoRow) => void
  pasteProblem: string
  now: number
  step: number
  total: number
}) {
  const { t, i18n } = useTranslation()
  const empty = !lists.favourites.length && !lists.recents.length && !lists.contacts.length
  return <Stack spacing={2.5}>
    <StepHeader ref={headingRef} id="paystep-who-title" title={t('paystep_who_title')} step={step} total={total} />
    {notice}
    <Box>
      {search}
      {/* Scan sits inside the search field while it's empty; the clipboard offer, when there is one, under it. */}
      {offer && <Stack direction="row" gap={1} flexWrap="wrap" sx={{ mt: 1.5 }}>{offer}</Stack>}
      {pasteProblem && <Typography id="paystep-paste-problem" role="status" variant="body2" color="text.secondary" sx={{ mt: 1 }}>{pasteProblem}</Typography>}
    </Box>
    {chosen}
    {lists.favourites.length > 0 && <Box component="section" aria-labelledby="paystep-favourites">
      <ListHead id="paystep-favourites" title={t('paystep_favourites')} />
      <Box component="ul" sx={{ ...listReset, display: 'flex', gap: 0.5, overflowX: 'auto', pb: 0.5, scrollbarWidth: 'thin' }}>
        {lists.favourites.map(row => <Box component="li" key={row.recipient} sx={{ flexShrink: 0 }}>
          <ButtonBase onClick={() => onPick(row)} title={row.recipient} aria-label={t('paystep_pay_person', { name: label(row) })}
            sx={theme => ({ width: 84, px: 0.5, pt: 1, pb: 0.75, borderRadius: 3, display: 'flex', flexDirection: 'column', gap: 0.75, '&:hover': { bgcolor: alpha(theme.palette.text.primary, 0.04) }, '&.Mui-focusVisible': focusRing(theme) })}>
            <SigilFace recipient={row.recipient} kind={row.kind} photo={row.photo} size={48} />
            <Typography variant="caption" noWrap sx={{ maxWidth: '100%', fontWeight: 500, color: 'text.primary' }}>{label(row)}</Typography>
          </ButtonBase>
        </Box>)}
      </Box>
    </Box>}
    {lists.recents.length > 0 && <Box component="section" aria-labelledby="paystep-recents">
      <ListHead id="paystep-recents" title={t('paystep_recents')} aside={t('payments_v2_recent_private')} />
      <Box component="ul" sx={listReset}>
        {lists.recents.map(row => <Box component="li" key={row.recipient} sx={{ position: 'relative', '&:hover .forget, &:focus-within .forget': { opacity: 1 } }}>
          <ButtonBase onClick={() => onPick(row)} title={row.recipient} aria-keyshortcuts="Delete"
            onKeyDown={event => { if ((event.key === 'Delete' || event.key === 'Backspace') && !event.metaKey && !event.ctrlKey && !event.altKey) { event.preventDefault(); onForget(row) } }}
            sx={theme => ({ ...rowButton(theme), pr: 5 })}>
            <SigilFace recipient={row.recipient} kind={row.kind} photo={row.photo} size={36} />
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Typography variant="body2" noWrap sx={{ fontWeight: 500 }}>{label(row)}</Typography>
              <Typography variant="caption" color="text.secondary" noWrap component="p" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                {row.lastAmount !== undefined && <AmountDisplay abbreviate>{row.lastAmount}</AmountDisplay>}
                {row.lastPaidAt !== undefined && <> · {relativeTime(row.lastPaidAt, now, i18n.language)}</>}
              </Typography>
            </Box>
          </ButtonBase>
          <IconButton className="forget" size="small" tabIndex={-1} aria-label={t('payments_v2_recent_forget', { name: label(row) })} title={t('payments_v2_recent_forget', { name: label(row) })} onClick={() => onForget(row)}
            sx={{ position: 'absolute', top: '50%', right: 8, transform: 'translateY(-50%)', opacity: 0, color: 'text.secondary', '@media (hover: none)': { opacity: 1 } }}><CloseIcon sx={{ fontSize: 14 }} /></IconButton>
        </Box>)}
      </Box>
    </Box>}
    {lists.contacts.length > 0 && <Box component="section" aria-labelledby="paystep-contacts">
      <ListHead id="paystep-contacts" title={t('contacts_title')} />
      <Box component="ul" sx={listReset}>
        {lists.contacts.map(row => <Box component="li" key={row.recipient}>
          <ButtonBase onClick={() => onPick(row)} title={row.recipient} sx={rowButton}>
            <SigilFace recipient={row.recipient} kind={row.kind} photo={row.photo} size={36} />
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Typography variant="body2" noWrap sx={{ fontWeight: 500 }}>{label(row)}</Typography>
              <Typography variant="caption" color="text.secondary" noWrap component="p">{row.kind === 'address' ? t('contacts_badge_address') : row.name ? shortRecipient(row.recipient) : t('contacts_badge')}</Typography>
            </Box>
          </ButtonBase>
        </Box>)}
      </Box>
    </Box>}
    {empty && !chosen && <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', py: 1, textWrap: 'balance' }}>{t('paystep_who_empty')}</Typography>}
  </Stack>
}
