/**
 * What a prompt adds besides the question: what will happen (for a payment, "You'll pay X"
 * and the balance it leaves), whether the site has asked before, and a warning when a
 * payment looks out of line for the site. The memory behind it is approvalHistory.ts.
 */
import { useCallback, useContext, useMemo, type ReactNode } from 'react'
import { Box, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { Utils } from '@bsv/sdk'
import { WalletContext } from '../../WalletContext'
import AmountDisplay from '../AmountDisplay'
import { WarningOutlineIcon } from '../icons'
import { PermissionNote } from './PermissionSheet'
import { useAmountFormat } from './hooks'
import {
  approvalNotes, getSiteHistory, recordApproval, recordAsk,
  type ApprovalNote, type HistoryStorage, type SiteHistory
} from './approvalHistory'

const storage = (): HistoryStorage | null => {
  try { return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null } catch { return null }
}

/**
 * The history each request was shown with, as it was before the request was counted. Kept by
 * requestID so a re-render (or React's double-run in development) neither counts a request
 * twice nor shows it its own ask.
 */
const shown = new Map<string, SiteHistory>()
const SHOWN_LIMIT = 100

function historyFor (scope: string, originator: string, requestID: string): SiteHistory | null {
  const key = `${scope}|${requestID}`
  const cached = shown.get(key)
  if (cached) return cached
  const store = storage()
  if (!store) return null
  const before = getSiteHistory(store, scope, originator)
  recordAsk(store, scope, originator)
  shown.set(key, before)
  if (shown.size > SHOWN_LIMIT) shown.delete(shown.keys().next().value as string)
  return before
}

/**
 * The site's history for the request on screen, and `approve` to count an approval.
 * Pass no `requestID` while the request is not actually shown (the sheet is closed, or it is
 * being passed through by "Allow all"), so it is not counted as asked.
 */
export function useSiteHistory (originator: string | undefined, requestID: string | undefined) {
  const { activeProfile } = useContext(WalletContext)
  const scope = useMemo(() => {
    try { return activeProfile?.id ? Utils.toBase64(activeProfile.id) : '' } catch { return '' }
  }, [activeProfile])

  const history = useMemo(
    () => (originator && requestID ? historyFor(scope, originator, requestID) : null),
    [scope, originator, requestID]
  )

  /** Count an approval of a request from `site`; `spend` is the payment in sats, for a payment. */
  const approve = useCallback((site: string | undefined, spend?: number) => {
    const store = storage()
    if (store && site) recordApproval(store, scope, site, { spend })
  }, [scope])

  return { history, approve }
}

/**
 * Renders a translated sentence with a React node where `{{amount}}` is, so AmountDisplay
 * (the user's unit, fiat and tooltip) sits inside the sentence in any word order.
 */
function SentenceWithAmount ({ i18nKey, amount }: { i18nKey: string; amount: ReactNode }) {
  const { t } = useTranslation()
  const mark = '⁣amount⁣'
  const text = t(i18nKey, { amount: mark })
  const at = text.indexOf(mark)
  if (at < 0) return <>{text}</>
  return <>{text.slice(0, at)}{amount}{text.slice(at + mark.length)}</>
}

/**
 * The outcome of a payment: "You'll pay X" and "Balance after: about Y". The balance line is
 * left out until (and unless) the balance loads.
 */
export function PaymentOutcome ({ amount, balance }: { amount: number; balance: number | null | undefined }) {
  const { t } = useTranslation()
  const hasBalance = typeof balance === 'number' && Number.isFinite(balance)
  return (
    <Box sx={{ mb: 1.5, px: 1.5, py: 1.25, borderRadius: '12px', bgcolor: theme => theme.tokens.surfaceSunken }}>
      <Typography component="p" variant="body2" sx={{ fontWeight: 600, color: 'text.primary', overflowWrap: 'anywhere' }}>
        <SentenceWithAmount i18nKey="approval_you_pay" amount={<AmountDisplay>{amount}</AmountDisplay>} />
      </Typography>
      {hasBalance && (balance! >= amount ? (
        <Typography component="p" variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25, overflowWrap: 'anywhere' }}>
          <SentenceWithAmount i18nKey="approval_balance_after" amount={<AmountDisplay>{balance! - amount}</AmountDisplay>} />
        </Typography>
      ) : (
        <Typography component="p" variant="caption" sx={{ display: 'block', mt: 0.25, fontWeight: 600, color: theme => theme.tokens.error }}>
          {t('perm_not_enough')}
        </Typography>
      ))}
    </Box>
  )
}

/** A warning-tone note: a light warning tint, text in primary ink (as the "Not secure" box, WCAG 1.4.3). */
function WarningNote ({ children }: { children: ReactNode }) {
  return (
    <Box sx={{
      display: 'flex', gap: 1, px: 1.5, py: 1, mt: 1, mb: 0.5, borderRadius: '12px',
      bgcolor: theme => `color-mix(in srgb, ${theme.tokens.warning} 12%, transparent)`,
    }}>
      <WarningOutlineIcon aria-hidden="true" sx={{ fontSize: 16, mt: '2px', flexShrink: 0, color: theme => theme.tokens.warning }} />
      <Typography component="p" variant="caption" sx={{ color: 'text.primary', fontWeight: 600, overflowWrap: 'anywhere' }}>{children}</Typography>
    </Box>
  )
}

/**
 * The site's context line, and for a payment (`spend` in sats) any risk note. Nothing until
 * the history is known.
 */
export function ApprovalNotes ({ history, spend }: { history: SiteHistory | null; spend?: number }) {
  const { t } = useTranslation()
  const amounts = useAmountFormat()
  if (!history) return null
  const text = (note: ApprovalNote) => t(note.key, {
    ...(note.values?.count != null ? { count: note.values.count } : {}),
    ...(note.values?.amount != null ? { amount: amounts.text(note.values.amount) } : {}),
  })
  return (
    <>
      {approvalNotes(history, spend).map(note => note.tone === 'warning'
        ? <WarningNote key={note.key}>{text(note)}</WarningNote>
        : <PermissionNote key={note.key}>{text(note)}</PermissionNote>
      )}
    </>
  )
}
