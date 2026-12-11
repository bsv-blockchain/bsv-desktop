import { Box, Typography } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { useTranslation } from 'react-i18next'
import { splitDifference, type AddressParts } from './lookAlike'
import type { RecipientLookalike } from './recipientCheck'

/** One key or address in full, its differing middle marked (tinted, bold and underlined, so not by colour alone). */
function MarkedAddress({ parts }: { parts: AddressParts }) {
  return <Typography component="dd" variant="body2" dir="ltr" sx={{ m: 0, mt: '2px', fontFamily: theme => (theme as any).fonts?.mono, wordBreak: 'break-all', unicodeBidi: 'isolate', textAlign: 'start', color: 'text.primary' }}>
    {parts.start}
    <Box component="mark" sx={theme => ({ color: theme.tokens.error, fontWeight: 700, textDecoration: 'underline', textDecorationThickness: 2, textUnderlineOffset: 3, bgcolor: alpha(theme.tokens.error, theme.palette.mode === 'dark' ? 0.2 : 0.1), borderRadius: '3px', px: '2px' })}>{parts.middle}</Box>
    {parts.end}
  </Typography>
}

/** A translated sentence with `{{name}}` isolated from the text around it (RTL-safe). */
function WithName({ text, name }: { text: (name: string) => string; name: string }) {
  const mark = '⁣name⁣'
  const sentence = text(mark)
  const at = sentence.indexOf(mark)
  if (at < 0) return <>{sentence}</>
  return <>{sentence.slice(0, at)}<Box component="bdi" sx={{ fontWeight: 700 }}>{name}</Box>{sentence.slice(at + mark.length)}</>
}

/**
 * "Check this recipient": the one being paid looks like someone this wallet knows but isn't
 * them (recipientCheck.ts): a key or address that shares its ends with a known one (address
 * poisoning), or a person whose name matches a contact's. Both are shown in full with the
 * differing middle marked. role="alert", so it is announced when it appears; the
 * review's Pay button then reads "Pay anyway".
 */
export default function LookAlikeAlert({ address, known }: { address: string; known: RecipientLookalike }) {
  const { t } = useTranslation()
  const [paying, before] = splitDifference(address, known.value)
  const row = { px: 2, py: 1.25 }
  // A comparison card, not a note: no icon, the title in the error ink, a red border, and the two values stacked in a sunken panel so the marked middles line up.
  return <Box role="alert" data-recipient-lookalike={known.byName ? 'name' : 'edges'} sx={theme => ({
    borderRadius: '14px', p: 2, bgcolor: theme.tokens.backgroundElevated,
    border: `1px solid ${alpha(theme.tokens.error, theme.palette.mode === 'dark' ? 0.5 : 0.4)}`,
  })}>
    <Typography component="p" variant="subtitle1" sx={{ fontWeight: 700, color: theme => theme.tokens.error, lineHeight: 1.3 }}>{t('pay_recipient_lookalike_title')}</Typography>
    <Typography variant="body2" sx={{ mt: 0.5, color: 'text.primary', textWrap: 'pretty' }}><WithName text={name => t('pay_recipient_lookalike_body', { name })} name={known.label} /></Typography>
    <Box component="dl" sx={theme => ({ m: 0, mt: 1.5, borderRadius: '10px', bgcolor: theme.tokens.surfaceSunken, border: `1px solid ${theme.tokens.surfaceSunkenBorder}`, overflow: 'hidden' })}>
      <Box sx={row}><Typography component="dt" variant="caption" color="text.secondary">{t('payy_lookalike_paying')}</Typography><MarkedAddress parts={paying} /></Box>
      <Box sx={theme => ({ ...row, borderTop: `1px solid ${theme.tokens.hairline}` })}><Typography component="dt" variant="caption" color="text.secondary"><bdi>{known.label !== known.value && !known.label.includes('…') ? known.label : t('payy_lookalike_known')}</bdi></Typography><MarkedAddress parts={before} /></Box>
    </Box>
  </Box>
}
