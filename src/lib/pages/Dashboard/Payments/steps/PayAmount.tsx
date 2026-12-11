import React, { type ReactNode, type Ref } from 'react'
import { Box, ButtonBase, Chip, Link, Stack, TextField, Typography } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { useTranslation } from 'react-i18next'
import SigilFace from '../../../../components/sigil/SigilFace'
import { NOTE_MAX } from '../paymentProtocol'
import { tonal } from '../groupStyles'
import StepHeader from './StepHeader'

/**
 * Step 2, How much: who is being paid (a chip; choosing it goes back to step 1), the amount as the
 * one big thing (the page's AmountInput, with its money/sats swap and Max), quick amounts, one line
 * with the network fee and what is left, and "Add a note". `next` is the page's Next button.
 */
export default function PayAmount({ headingRef, onBack, who, onChangeWho, amountField, quick, onQuick, feeLine, linkNote, note, onNote, noteOpen, onOpenNote, noteAllowed, onEnter, alerts, next, step, total }: {
  headingRef: Ref<HTMLHeadingElement>
  onBack: () => void
  who: { recipient: string; kind: 'identity' | 'address'; name: string; detail: string; photo?: string }
  onChangeWho: () => void
  amountField: ReactNode
  /** quick amounts, with their labels; empty when the amount is fixed by the link */
  quick: { sats: number; label: string }[]
  onQuick: (sats: number) => void
  feeLine: ReactNode
  /** the note the payment link carries ("For: …") */
  linkNote?: string
  note: string
  onNote: (value: string) => void
  noteOpen: boolean
  onOpenNote: () => void
  /** a note can only go with a payment to a wallet (not to a BSV address) */
  noteAllowed: boolean
  /** Enter in the note field: Next */
  onEnter: () => void
  alerts?: ReactNode
  next: ReactNode
  step: number
  total: number
}) {
  const { t } = useTranslation()
  return <Stack spacing={2.5}>
    <StepHeader ref={headingRef} id="paystep-amount-title" title={t('paystep_amount_title')} step={step} total={total} onBack={onBack} />
    <Box sx={{ display: 'flex', justifyContent: 'center' }}>
      <ButtonBase onClick={onChangeWho} aria-label={t('paystep_change_who', { name: who.name })} title={who.recipient}
        sx={theme => ({ gap: 1, pl: 0.5, pr: 1.75, py: 0.5, borderRadius: 99, maxWidth: '100%', bgcolor: alpha(theme.palette.text.primary, 0.06), '&:hover': { bgcolor: alpha(theme.palette.text.primary, 0.1) }, '&.Mui-focusVisible': { outline: '2px solid', outlineColor: theme.tokens.focusRing, outlineOffset: 2 } })}>
        <SigilFace recipient={who.recipient} kind={who.kind} photo={who.photo} size={28} />
        <Box sx={{ minWidth: 0, textAlign: 'left' }}>
          <Typography variant="body2" noWrap sx={{ fontWeight: 600, lineHeight: 1.2 }}>{who.name}</Typography>
          {who.detail && <Typography variant="caption" noWrap component="p" color="text.secondary" sx={{ lineHeight: 1.2 }}>{who.detail}</Typography>}
        </Box>
      </ButtonBase>
    </Box>
    {linkNote && <Typography variant="body2" sx={{ textAlign: 'center', overflowWrap: 'anywhere' }}>{t('payy_for', { note: linkNote })}</Typography>}
    <Box>
      {amountField}
      {quick.length > 0 && <Stack direction="row" gap={1} flexWrap="wrap" justifyContent="center" sx={{ mt: 1.5 }} role="group" aria-label={t('paystep_quick_label')}>
        {quick.map(row => <Chip key={row.sats} clickable size="small" sx={[tonal, { fontVariantNumeric: 'tabular-nums' }]} label={row.label} onClick={() => onQuick(row.sats)} />)}
      </Stack>}
      {/* The fee and what is left, once typing pauses; announced politely. */}
      <Typography variant="body2" color="text.secondary" aria-live="polite" sx={{ mt: 1.25, textAlign: 'center', fontVariantNumeric: 'tabular-nums', minHeight: 20 }}>{feeLine}</Typography>
    </Box>
    {noteAllowed && (noteOpen || note
      ? <TextField fullWidth autoFocus={noteOpen && !note} label={t('payy_note_optional')} value={note} inputProps={{ maxLength: NOTE_MAX }} onChange={event => onNote(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && !event.metaKey && !event.ctrlKey) { event.preventDefault(); onEnter() } }} helperText={t('paystep_note_help')} />
      : <Box sx={{ textAlign: 'center' }}><Link component="button" type="button" variant="body2" onClick={onOpenNote} sx={{ fontWeight: 500 }}>{t('paystep_add_note')}</Link></Box>)}
    {alerts}
    {next}
  </Stack>
}
