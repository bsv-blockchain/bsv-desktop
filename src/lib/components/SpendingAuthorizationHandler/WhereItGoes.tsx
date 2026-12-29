import { useId, useState } from 'react'
import { Box, Button, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { buildSpendingBreakdown, hiddenRowCount, visibleRows, ttnRowLabel, type BreakdownRow } from './spendingBreakdown'

/**
 * "Where it goes" for an app's payment: each output the app asked for (with the app's own
 * description), any storage service charge, coins the app put in itself, then the network fee.
 * Long lists show three rows and a "Show all" button.
 *
 * The request carries no locking scripts, so there are no addresses and no change rows (see
 * spendingBreakdown.ts); the footnote says the names come from the app.
 *
 * Key it by request so "Show all" starts closed for each one.
 */
export default function WhereItGoes ({ lineItems, total, format, ttnTransfer }: {
  ttnTransfer?: boolean
  lineItems: unknown
  /** the request's total, in satoshis */
  total: number
  format: (sats: number) => string
}) {
  const { t } = useTranslation()
  const listId = useId()
  const headingId = useId()
  const [expanded, setExpanded] = useState(false)
  const { rows, fee, unexplained } = buildSpendingBreakdown(lineItems, total)
  if (!rows.length && fee == null) return null

  const shown = visibleRows(rows, !!ttnTransfer || expanded)
  const hidden = hiddenRowCount(rows, expanded)
  // Only lists longer than the collapsed few get the button.
  const canToggle = !ttnTransfer && hiddenRowCount(rows, false) > 0

  const label = (row: BreakdownRow) => {
    const trialLabel = ttnTransfer && ttnRowLabel(row)
    if (trialLabel) return trialLabel
    switch (row.kind) {
      case 'serviceCharge': return t('spendy_service_charge')
      case 'appInput': return row.description ? t('spendy_app_input', { description: row.description }) : t('spendy_app_input_unnamed')
      default: return row.description || t('spendy_output_unnamed')
    }
  }
  const value = (row: BreakdownRow) => row.kind === 'appInput' ? `−${format(row.satoshis)}` : format(row.satoshis)

  const rowSx = { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 2, py: 0.75 } as const
  const valueSx = {
    m: 0, fontWeight: 600, color: 'text.primary', textAlign: 'right', flexShrink: 0,
    fontVariantNumeric: 'tabular-nums',
  } as const
  const line = (key: string, dt: string, dd: string) => (
    <Box key={key} sx={rowSx}>
      <Typography component="dt" variant="caption" color="text.secondary" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>{dt}</Typography>
      <Typography component="dd" variant="caption" sx={valueSx}>{dd}</Typography>
    </Box>
  )

  return (
    // The one-time TTN flow has no scope choice or disclosure button.
    // Let keyboard users reach its details in either scrolling container.
    <Box component="section" aria-labelledby={headingId} tabIndex={ttnTransfer ? 0 : undefined} sx={{
      '&:focus-visible': { outline: theme => `3px solid ${theme.tokens.focusRing}`, outlineOffset: 2 },
      mt: 1.5, px: 1.5, py: 1, borderRadius: '12px',
      bgcolor: theme => theme.tokens.fillTertiary,
    }}>
      <Typography id={headingId} component="h3" variant="caption" sx={{ display: 'block', fontWeight: 600, color: 'text.primary', mb: 0.25 }}>
        {ttnTransfer ? 'Test transfer cost' : t('spendy_where_title')}
      </Typography>
      {rows.length > 0 && (
        <Box component="dl" id={listId} sx={{ m: 0 }}>
          {shown.map((row, i) => line(`row-${i}`, label(row), value(row)))}
        </Box>
      )}
      {canToggle && (
        <Button
          size="small"
          variant="text"
          onClick={() => setExpanded(e => !e)}
          aria-expanded={expanded}
          aria-controls={listId}
          sx={{
            minHeight: 44, px: 1, ml: -1, color: 'text.primary',
            '&:focus-visible': { outline: theme => `3px solid ${theme.tokens.focusRing}`, outlineOffset: 2 },
          }}
        >
          {expanded ? t('spendy_show_fewer') : t('spendy_show_all', { count: hidden })}
        </Button>
      )}
      {(fee != null || unexplained > 0) && (
        <Box component="dl" sx={{ m: 0, ...(rows.length > 0 ? { borderTop: '1px solid', borderColor: 'divider', mt: 0.5, pt: 0.25 } : {}) }}>
          {fee != null && line('fee', t('payx_fee'), format(fee))}
          {unexplained > 0 && line('other', t('spendy_unexplained'), format(unexplained))}
        </Box>
      )}
      {rows.some(row => row.kind === 'output' || row.kind === 'other') && (
        <Typography component="p" variant="caption" color="text.secondary" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>
          {ttnTransfer ? 'Labels come from the request. It includes no addresses.' : t('spendy_names_note')}
        </Typography>
      )}
    </Box>
  )
}
