import { identonym } from '../../../components/sigil/identityDisplay'
import React, { useEffect, useState } from 'react'
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Paper, Typography } from '@mui/material'
import { group, groupRow, SectionHead } from './groupStyles'
import AmountDisplay from '../../../components/AmountDisplay'
import CopyTextButton from '../CopyTextButton'
import { dismissKeptDirectPayment, listKeptDirectPayments, subscribeKeptDirectPayments } from './directPayments'
import type { KeptDirectPaymentInfo, KeptDirectPaymentsList } from './directPayments'
import { canDismissKept, dismissConfirmText, KEPT_UNREADABLE, keptStatusText, keptUnknownText, recoveryDetails } from './directReceipts'

const short = (value: string) => identonym(value) || `${value.slice(0, 12)}…${value.slice(-6)}`

/**
 * Direct payments this wallet acknowledged as received but has not added yet (see
 * directPayments.ts), with each one's state; renders nothing when there are none. A payment
 * that needs attention offers its recovery details: its payer will not send it again, and only
 * this device can add it. Once they were copied here, the user may dismiss it, after a
 * confirmation. A stored list, or entries, this version cannot read are left as they are, and
 * said so.
 */
export default function KeptDirectPayments({ identity, chain }: { identity: string; chain: string }) {
  const [kept, setKept] = useState<KeptDirectPaymentsList>(() => listKeptDirectPayments(identity, chain))
  /** Payments whose recovery details were copied in this view: only these can be dismissed. */
  const [copiedKeys, setCopiedKeys] = useState<ReadonlySet<string>>(new Set())
  const [confirming, setConfirming] = useState<KeptDirectPaymentInfo | null>(null)
  const [problem, setProblem] = useState('')
  useEffect(() => {
    setCopiedKeys(new Set())
    const read = () => setKept(listKeptDirectPayments(identity, chain))
    read()
    return subscribeKeptDirectPayments(read)
  }, [identity, chain])
  if (kept.payments.length === 0 && !kept.unreadable && kept.unknown === 0) return null
  const copied = (p: KeptDirectPaymentInfo) => { setProblem(''); setCopiedKeys(keys => new Set(keys).add(p.key)) }
  const dismiss = () => {
    if (!confirming) return
    try {
      dismissKeptDirectPayment(identity, chain, confirming.key)
      setProblem('')
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e))
    }
    setConfirming(null)
  }
  return <Box component="section" aria-labelledby="payments-kept-title">
    <SectionHead id="payments-kept-title" marker="info.main" title="Received, not yet in your wallet" description="Direct payments your wallet confirmed receiving but has not added yet. They stay on this device until your wallet adds them, even if you sign out or remove the wallet." />
    {kept.unreadable && <Alert severity="warning" sx={{ mb: 1 }}>{KEPT_UNREADABLE}</Alert>}
    {kept.unknown > 0 && <Alert severity="warning" sx={{ mb: 1 }}>{keptUnknownText(kept.unknown)}</Alert>}
    {problem && <Alert severity="warning" sx={{ mb: 1 }}>{problem}</Alert>}
    {kept.payments.length > 0 && <Paper elevation={0} sx={group}>{kept.payments.map(p => <Box key={p.key} sx={groupRow}>
      <Typography variant="subtitle1" sx={{ fontVariantNumeric: 'tabular-nums' }}><AmountDisplay>{p.amount}</AmountDisplay></Typography>
      <Typography color="text.secondary" variant="caption" title={p.sender} sx={{ display: 'block', mt: 0.25 }}>From {short(p.sender)} · {new Date(p.receivedAt).toLocaleString()}</Typography>
      <Alert severity={p.needsAttention ? 'warning' : 'info'} sx={{ mt: 1 }} action={p.needsAttention ? <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
        <CopyTextButton size="small" value={() => recoveryDetails(p, { identity, chain })} onCopied={() => copied(p)} onFailed={() => setProblem('Couldn\'t copy. Try again. The payment stays on this device.')}>Copy recovery details</CopyTextButton>
        {canDismissKept(p, copiedKeys) && <Button size="small" color="inherit" onClick={() => setConfirming(p)}>Dismiss</Button>}
      </Box> : undefined}>{keptStatusText(p)}</Alert>
    </Box>)}</Paper>}
    <Dialog open={confirming !== null} onClose={() => setConfirming(null)} maxWidth="xs" fullWidth>
      <DialogTitle>Dismiss this payment?</DialogTitle>
      <DialogContent><DialogContentText>{confirming && dismissConfirmText(confirming)}</DialogContentText></DialogContent>
      <DialogActions>
        <Button onClick={() => setConfirming(null)}>Cancel</Button>
        <Button color="error" onClick={dismiss}>Dismiss payment</Button>
      </DialogActions>
    </Dialog>
  </Box>
}
