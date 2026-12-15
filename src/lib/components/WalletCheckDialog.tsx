import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { useHistory } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Alert, Box, Button, CircularProgress, Stack, Typography } from '@mui/material'

import { WalletContext } from '../WalletContext'
import BottomSheet from './BottomSheet'
import { getWalletService } from '../hooks/useWalletService'
import { beginUserWalletOperation } from '../services/httpBridgeSession'
import { CHECK_STEPS, runWalletCheck, type CheckStepId, type StepOutcome, type WalletCheckResult } from '../services/walletCheck/runWalletCheck'
import { createWalletCheckPorts, walletCheckDepsFromService } from '../services/walletCheck/ports'
import { createSingleFlight } from '../services/walletCheck/singleFlight'
import { AlertCircleOutlineIcon, CheckmarkCircleIcon, EllipseOutlineIcon, RemoveCircleOutlineIcon, WarningOutlineIcon } from './icons'

/** Step status icon. Each state carries a text name so colour isn't the only signal (WCAG 1.4.1, 1.1.1). */
function StatusIcon({ outcome, active }: { outcome?: StepOutcome; active: boolean }) {
  const { t } = useTranslation()
  if (active) return <CircularProgress size={20} aria-label={t('a11y_check_status_running')} />
  // Not-started and skipped icons are status graphics (3:1 for 1.4.11), so use tertiary ink rather than disabled.
  if (!outcome) return <EllipseOutlineIcon role="img" aria-label={t('a11y_check_status_pending')} sx={{ color: 'text.secondary' }} />
  if (outcome.status === 'ok') return <CheckmarkCircleIcon role="img" aria-label={t('a11y_check_status_ok')} color="success" />
  if (outcome.status === 'skipped') return <RemoveCircleOutlineIcon role="img" aria-label={t('a11y_check_status_skipped')} sx={{ color: 'text.secondary' }} />
  if (outcome.status === 'attention') return <WarningOutlineIcon role="img" aria-label={t('a11y_check_status_attention')} color="warning" />
  return <AlertCircleOutlineIcon role="img" aria-label={t('a11y_check_status_failed')} color="error" />
}

/** Shared by every sheet instance: WalletHome unmounts on navigation, but a check keeps running. */
const checkInFlight = createSingleFlight()

export default function WalletCheckDialog({ open, onClose }: { open: boolean; onClose(): void }) {
  const history = useHistory()
  const { t } = useTranslation()
  const { refreshAppWallet } = useContext(WalletContext)
  const refreshRef = useRef(refreshAppWallet)
  refreshRef.current = refreshAppWallet
  const [outcomes, setOutcomes] = useState<Partial<Record<CheckStepId, StepOutcome>>>({})
  const [active, setActive] = useState<CheckStepId | null>(null)
  const [result, setResult] = useState<WalletCheckResult | null>(null)
  const [failure, setFailure] = useState('')
  const [running, setRunning] = useState(false)
  const [finishing, setFinishing] = useState(false)
  // One check at a time: StrictMode's double effect, re-opening, and "Run again"
  // must never start a second set of repairs while one is still going.
  const runningRef = useRef(false)
  const skipResolvers = useRef(new Map<CheckStepId, () => void>())
  const skippedIds = useRef(new Set<CheckStepId>())

  const run = useCallback(async () => {
    if (runningRef.current) return
    if (!checkInFlight.tryStart()) { setFailure('A check is already running in the background. Give it a minute, then open Troubleshoot again.'); return }
    runningRef.current = true
    setRunning(true)
    skipResolvers.current.clear(); skippedIds.current.clear()
    setOutcomes({}); setResult(null); setFailure(''); setActive(null)
    let release: (() => void) | undefined
    try {
      try { release = beginUserWalletOperation() }
      catch { throw new Error('Your wallet is busy right now. Try again in a moment.') }
      const ports = createWalletCheckPorts(walletCheckDepsFromService(getWalletService(), () => refreshRef.current()))
      const res = await runWalletCheck(ports, {
        onStepStart: id => setActive(id),
        onStepDone: (id, outcome) => { setActive(null); setOutcomes(prev => ({ ...prev, [id]: outcome })) },
      }, {
        isSkipped: id => skippedIds.current.has(id),
        whenSkipped: id => new Promise<void>(resolve => skipResolvers.current.set(id, resolve)),
      })
      setResult(res)
      // Repairs can change spendable coins; refresh the balance (same event Payments uses).
      if (res.fixed.length > 0) window.dispatchEvent(new CustomEvent('balance-changed'))
      // A skipped or timed-out step may still be mid-repair: hold the wallet
      // lock (and keep "Run again" hidden) until it actually finishes.
      if (res.pending.length) {
        setFinishing(true)
        await Promise.allSettled(res.pending)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setFailure(message.startsWith('Your wallet is busy') ? message : `The check couldn't run: ${message}`)
    } finally {
      release?.()
      runningRef.current = false
      checkInFlight.finish()
      setFinishing(false)
      setRunning(false)
      setActive(null)
    }
  }, [])

  useEffect(() => { if (open) void run() }, [open, run])

  const skip = (id: CheckStepId) => { skippedIds.current.add(id); skipResolvers.current.get(id)?.() }
  const go = (to: string) => { onClose(); history.push(to) }

  return <BottomSheet open={open} onClose={onClose} title="Troubleshoot"
    description="Checking your wallet and fixing what we can. This can take a minute. You can close this window while it runs."
    actions={<>
      {!running && <Button onClick={() => void run()}>Run again</Button>}
      <Button variant="contained" onClick={onClose}>{running ? 'Close' : 'Done'}</Button>
    </>}>
      {failure && <Alert severity="error" sx={{ mb: 2 }}>{failure}</Alert>}
      <Stack component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }} gap={1.5} aria-live="polite" aria-relevant="additions text">
        {CHECK_STEPS.map(({ id, title }) => {
          const outcome = outcomes[id]
          return <Stack component="li" key={id} direction="row" gap={1.5} alignItems="flex-start">
            <Box sx={{ pt: 0.25, width: 24, display: 'grid', placeItems: 'center' }}><StatusIcon outcome={outcome} active={active === id} /></Box>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="body1">{title}</Typography>
              {outcome && <Typography variant="body2" color="text.secondary">{outcome.message}</Typography>}
              {outcome?.fixed?.map(f => <Typography key={f} variant="body2" color="success.main"><span aria-hidden="true">✓ </span>{f}</Typography>)}
              {outcome?.action && <Button size="small" sx={{ ml: '-10px', mt: 0.5 }} onClick={() => go(outcome.action!.to)}>{outcome.action.label}</Button>}
            </Box>
            {active === id && <Button size="small" aria-label={t('a11y_check_skip_step', { step: title })} onClick={() => skip(id)} sx={{ color: 'text.secondary' }}>Skip</Button>}
          </Stack>
        })}
      </Stack>
      {result && <Alert sx={{ mt: 3 }} severity={result.needsYou.length ? (result.allOk ? 'warning' : 'error') : 'success'}>
        {result.needsYou.length === 0 && result.fixed.length === 0 && 'All good. Your wallet is working.'}
        {result.needsYou.length === 0 && result.fixed.length > 0 && `Fixed ${result.fixed.length} problem${result.fixed.length === 1 ? '' : 's'}.`}
        {result.needsYou.length > 0 && `${result.needsYou.length} item${result.needsYou.length === 1 ? ' needs' : 's need'} your attention. Use the buttons above.`}
      </Alert>}
      {finishing && <Stack role="status" direction="row" gap={1} alignItems="center" sx={{ mt: 2 }}>
        <CircularProgress size={16} aria-hidden="true" />
        <Typography variant="body2" color="text.secondary">Finishing a step in the background…</Typography>
      </Stack>}
  </BottomSheet>
}
