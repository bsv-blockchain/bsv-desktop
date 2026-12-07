import { useState, useContext, useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Typography, Box, Paper, Button, Chip, Alert,
  Collapse, Divider, LinearProgress, Dialog,
  DialogTitle, DialogContent, DialogActions
} from '@mui/material'
import { toast } from '../../../utils/toast'
import { visuallyHidden } from '@mui/utils'
import { WalletContext } from '../../../WalletContext.js'
import type { ListActionsArgs, ListOutputsResult } from '@bsv/sdk'
import { Wallet } from '@bsv/wallet-toolbox-client'
import { beginUserWalletOperation } from '../../../services/httpBridgeSession'
import { readCount } from '../../../utils/listOutputsCount'
import { EmptyState } from '../../../components/art/EmptyState'
import { HealthyArt } from '../../../components/art/HealthyArt'
import { ChevronDownIcon } from '../../../components/icons'

interface DiagnosisResults {
  failedCount: number
  unsignedCount: number
  unprocessedCount: number
  nosendCount: number
  totalOutputs: number
  spendableOutputs: number
}

/** A listOutputs page whose `totalOutputs` has been read as an exact count. */
type OutputsView = Omit<ListOutputsResult, 'totalOutputs'> & { totalOutputs: number }

interface ActionItem {
  txid: string
  description: string
  status: string
  satoshis: number
  labels: string[]
}

interface ConfirmationState {
  open: boolean
  title: string
  message: string
  onConfirm: () => void
}

const WalletDiagnosis = () => {
  const { t } = useTranslation()
  const { wallet: rawWallet } = useContext(WalletContext)
  const mutationLock = useRef(false)

  const [expanded, setExpanded] = useState(false)
  const [loading, setLoading] = useState(false)
  const [diagnosis, setDiagnosis] = useState<DiagnosisResults | null>(null)
  const [actions, setActions] = useState<ActionItem[]>([])
  // Whether a load (or a cleanup) has run, so an empty list means "nothing wrong" rather than "not checked yet".
  const [actionsChecked, setActionsChecked] = useState(false)
  const [outputs, setOutputs] = useState<OutputsView | null>(null)
  const [operationLog, setOperationLog] = useState<string[]>([])
  const [confirmation, setConfirmation] = useState<ConfirmationState>({
    open: false, title: '', message: '', onConfirm: () => {}
  })

  const addLog = useCallback((message: string) => {
    const timestamp = new Date().toLocaleTimeString()
    setOperationLog(prev => [...prev, `[${timestamp}] ${message}`])
  }, [])

  const getWallet = useCallback(() => {
    if (!rawWallet) throw new Error('Your wallet is not available. Sign in and try again.')
    return rawWallet
  }, [rawWallet])

  const getWalletClass = useCallback((): Wallet => {
    const wallet = getWallet()
    if (!(wallet instanceof Wallet)) {
      throw new Error('Advanced diagnosis is not available for this wallet type because it needs direct wallet access.')
    }
    return wallet
  }, [getWallet])

  const confirm = useCallback((title: string, message: string, onConfirm: () => void | Promise<void>) => {
    setConfirmation({ open: true, title, message, onConfirm: async () => {
      if (mutationLock.current) return
      mutationLock.current = true
      let release: (() => void) | undefined
      try {
        release = beginUserWalletOperation()
        await onConfirm()
      } catch (error) { toast.error(error.message || 'Couldn\'t start the operation') }
      finally { release?.(); mutationLock.current = false }
    } })
  }, [])

  const closeConfirmation = useCallback(() => {
    setConfirmation({ open: false, title: '', message: '', onConfirm: () => {} })
  }, [])

  // --- Run Diagnosis ---
  const runDiagnosis = useCallback(async () => {
    setLoading(true)
    addLog('Starting wallet diagnosis…')
    try {
      const wallet = getWallet()

      // List all actions and count by status client-side
      let failedCount = 0
      let unsignedCount = 0
      let unprocessedCount = 0
      let nosendCount = 0

      try {
        const allActions = await wallet.listActions({
          labels: [],
          limit: 10000,
          offset: 0,
        })
        for (const action of allActions.actions) {
          if (action.status === 'failed') failedCount++
          else if (action.status === 'unsigned') unsignedCount++
          else if (action.status === 'unprocessed') unprocessedCount++
          else if (action.status === 'nosend') nosendCount++
        }
      } catch (e: any) {
        addLog(`Warning: could not list actions (${e?.message || String(e)})`)
      }

      // Also try Wallet class methods for more accurate counts
      try {
        const walletClass = getWalletClass()
        const failedRes = await walletClass.listFailedActions({ labels: [], limit: 1, offset: 0 })
        failedCount = failedRes.totalActions
      } catch { /* use client-side count */ }

      try {
        const walletClass = getWalletClass()
        const nosendRes = await walletClass.listNoSendActions({ labels: [], limit: 1, offset: 0 })
        nosendCount = nosendRes.totalActions
      } catch { /* use client-side count */ }

      // Query outputs
      let totalOutputs = 0
      let spendableOutputs = 0
      try {
        const outputRes = await wallet.listOutputs({
          basket: 'default',
          include: 'locking scripts',
          limit: 10000,
          offset: 0
        })
        totalOutputs = readCount(outputRes.totalOutputs, 'Outputs')
        spendableOutputs = outputRes.outputs.filter(o => o.spendable).length
      } catch (e) {
        addLog(`Warning: could not query outputs (${e instanceof Error ? e.message : String(e)})`)
      }

      const results: DiagnosisResults = {
        failedCount,
        unsignedCount,
        unprocessedCount,
        nosendCount,
        totalOutputs,
        spendableOutputs,
      }

      setDiagnosis(results)
      addLog(`Diagnosis complete: ${results.failedCount} failed, ${results.unsignedCount} unsigned, ${results.unprocessedCount} unprocessed, ${results.nosendCount} nosend`)
      addLog(`Outputs: ${results.spendableOutputs} spendable of ${results.totalOutputs} total`)
      toast.success('Diagnosis complete.')
    } catch (e: any) {
      const msg = e?.message || String(e)
      addLog(`Diagnosis failed: ${msg}`)
      toast.error('Diagnosis failed')
    } finally {
      setLoading(false)
    }
  }, [getWallet, getWalletClass, addLog])

  // --- Load Failed & Stuck Transactions ---
  const loadProblematicActions = useCallback(async () => {
    setLoading(true)
    addLog('Loading problem transactions…')
    try {
      const wallet = getWallet()
      const problematicStatuses = ['failed', 'unsigned', 'unprocessed', 'nosend']

      const results = await wallet.listActions({
        labels: [],
        limit: 1000,
        offset: 0,
      })

      const filteredActions = (results.actions || []).filter(
        a => problematicStatuses.includes(a.status || '')
      )

      const items: ActionItem[] = filteredActions.map(a => ({
        txid: a.txid || 'unknown',
        description: a.description || 'No description',
        status: a.status || 'unknown',
        satoshis: a.satoshis || 0,
        labels: a.labels || [],
      }))

      setActions(items)
      setActionsChecked(true)
      addLog(`Found ${items.length} problem transaction(s)`)
    } catch (e: any) {
      const msg = e?.message || String(e)
      addLog(`Failed to load transactions: ${msg}`)
      toast.error("Couldn't load transactions")
    } finally {
      setLoading(false)
    }
  }, [getWallet, addLog])

  // --- Abort a stuck (unsigned/unprocessed) transaction ---
  const abortStuckAction = useCallback((txid: string) => {
    confirm(
      'Abort stuck transaction',
      `Abort transaction ${txid.substring(0, 16)}…? You cannot undo this.`,
      async () => {
        closeConfirmation()
        setLoading(true)
        addLog(`Aborting stuck transaction ${txid.substring(0, 16)}...`)
        try {
          const wallet = getWallet()
          await wallet.abortAction({ reference: txid })
          addLog(`Successfully aborted transaction ${txid.substring(0, 16)}...`)
          toast.success('Transaction aborted.')
          setActions(prev => prev.filter(a => a.txid !== txid))
        } catch (e: any) {
          const msg = e?.message || String(e)
          addLog(`Failed to abort transaction: ${msg}`)
          toast.error("Couldn't abort the transaction")
        } finally {
          setLoading(false)
        }
      }
    )
  }, [confirm, closeConfirmation, getWallet, addLog])

  // --- Attempt recovery of failed actions ---
  const attemptRecovery = useCallback(() => {
    confirm(
      'Recover failed transactions',
      'This queues all failed transactions to be processed again. Continue?',
      async () => {
        closeConfirmation()
        setLoading(true)
        addLog('Attempting recovery of failed actions...')
        try {
          const walletClass = getWalletClass()
          const baseArgs: ListActionsArgs = { labels: [], limit: 100, offset: 0 }
          const result = await walletClass.listFailedActions(baseArgs, true)
          const count = result.totalActions || 0
          addLog(`Recovery queued for ${count} failed action(s)`)
          toast.success(`Recovery queued for ${count} ${count === 1 ? 'action' : 'actions'}`)
        } catch (e: any) {
          const msg = e?.message || String(e)
          addLog(`Recovery attempt failed: ${msg}`)
          toast.error("Couldn't recover failed actions")
        } finally {
          setLoading(false)
        }
      }
    )
  }, [confirm, closeConfirmation, getWalletClass, addLog])

  // --- Abort nosend actions ---
  const abortNosendActions = useCallback(() => {
    confirm(
      'Abort nosend transactions',
      'This aborts all nosend transactions, which were created but never broadcast. Continue?',
      async () => {
        closeConfirmation()
        setLoading(true)
        addLog('Aborting nosend actions...')
        try {
          const walletClass = getWalletClass()
          const baseArgs: ListActionsArgs = { labels: [], limit: 100, offset: 0 }
          const result = await walletClass.listNoSendActions(baseArgs, true)
          const count = result.totalActions || 0
          addLog(`Aborted ${count} nosend action(s)`)
          toast.success(`Aborted ${count} nosend ${count === 1 ? 'action' : 'actions'}`)
          setActions(prev => prev.filter(a => a.status !== 'nosend'))
        } catch (e: any) {
          const msg = e?.message || String(e)
          addLog(`Failed to abort nosend actions: ${msg}`)
          toast.error("Couldn't abort nosend actions")
        } finally {
          setLoading(false)
        }
      }
    )
  }, [confirm, closeConfirmation, getWalletClass, addLog])

  // --- Load Outputs ---
  const loadOutputs = useCallback(async () => {
    setLoading(true)
    addLog('Scanning outputs…')
    try {
      const wallet = getWallet()
      const result = await wallet.listOutputs({
        basket: 'default',
        include: 'locking scripts',
        limit: 10000,
        offset: 0
      })
      const view: OutputsView = { ...result, totalOutputs: readCount(result.totalOutputs, 'Outputs') }
      setOutputs(view)
      const spendable = view.outputs.filter(o => o.spendable).length
      addLog(`Found ${view.totalOutputs} output(s), ${spendable} spendable`)
    } catch (e: any) {
      const msg = e?.message || String(e)
      addLog(`Failed to load outputs: ${msg}`)
      toast.error("Couldn't load outputs")
    } finally {
      setLoading(false)
    }
  }, [getWallet, addLog])

  // --- Relinquish Output ---
  const relinquishOutput = useCallback((outpoint: string) => {
    confirm(
      'Relinquish output',
      `Relinquish output ${outpoint.substring(0, 20)}…? This removes it from tracking. You cannot undo this.`,
      async () => {
        closeConfirmation()
        setLoading(true)
        addLog(`Relinquishing output ${outpoint.substring(0, 20)}...`)
        try {
          const wallet = getWallet()
          await wallet.relinquishOutput({ basket: 'default', output: outpoint })
          addLog(`Successfully relinquished output ${outpoint.substring(0, 20)}...`)
          toast.success('Output relinquished.')
          // Functional update: a reload that landed while the relinquish was in
          // flight must not be overwritten by the list captured before it.
          setOutputs(prev => prev && prev.outputs.some(o => `${o.outpoint}` === outpoint)
            ? {
                ...prev,
                totalOutputs: Math.max(0, prev.totalOutputs - 1),
                outputs: prev.outputs.filter(o => `${o.outpoint}` !== outpoint),
              }
            : prev)
        } catch (e: any) {
          const msg = e?.message || String(e)
          addLog(`Failed to relinquish output: ${msg}`)
          toast.error("Couldn't relinquish the output")
        } finally {
          setLoading(false)
        }
      }
    )
  }, [confirm, closeConfirmation, getWallet, addLog, outputs])

  // --- Data Cleanup ---
  const runCleanup = useCallback(() => {
    confirm(
      'Clean up wallet data',
      'This aborts all stuck (unsigned and unprocessed) and nosend transactions. You cannot undo this. Continue?',
      async () => {
        closeConfirmation()
        setLoading(true)
        addLog('Starting data cleanup…')
        try {
          const wallet = getWallet()

          // Abort stuck transactions (unsigned + unprocessed)
          const stuckRes = await wallet.listActions({
            labels: [],
            limit: 1000,
            offset: 0,
          })
          const stuckTxs = (stuckRes.actions || []).filter(
            a => a.status === 'unsigned' || a.status === 'unprocessed'
          )

          let abortedCount = 0
          for (const action of stuckTxs) {
            if (action.txid) {
              try {
                await wallet.abortAction({ reference: action.txid })
                abortedCount++
              } catch (e: any) {
                addLog(`Warning: could not abort ${action.txid?.substring(0, 16)}… (${e?.message || String(e)})`)
              }
            }
          }
          addLog(`Aborted ${abortedCount} stuck transaction(s)`)

          // Abort nosend actions
          try {
            const walletClass = getWalletClass()
            const nosendRes = await walletClass.listNoSendActions({ labels: [], limit: 1000, offset: 0 }, true)
            addLog(`Aborted ${nosendRes.totalActions || 0} nosend action(s)`)
          } catch (e: any) {
            addLog(`Warning: could not abort nosend actions (${e?.message || String(e)})`)
          }

          toast.success('Cleanup complete.')
          addLog('Data cleanup finished')
          setActions([])
          setActionsChecked(true)
        } catch (e: any) {
          const msg = e?.message || String(e)
          addLog(`Cleanup failed: ${msg}`)
          toast.error("Couldn't finish cleanup")
        } finally {
          setLoading(false)
        }
      }
    )
  }, [confirm, closeConfirmation, getWallet, getWalletClass, addLog])

  // --- Review Spendable Outputs (deep chain sync) ---
  const [reviewResults, setReviewResults] = useState<{ total: number, invalid: number } | null>(null)

  const reviewSpendableOutputs = useCallback((release: boolean) => {
    const action = release
      ? 'review all spendable outputs and release (mark unspendable) any that are no longer valid UTXOs on-chain'
      : 'review all spendable outputs against the blockchain to find invalid ones'
    confirm(
      release ? 'Review and release invalid outputs' : 'Review spendable outputs',
      `This will ${action}. ${release ? 'You cannot undo this. ' : ''}Continue?`,
      async () => {
        closeConfirmation()
        setLoading(true)
        addLog(`Reviewing spendable outputs (all=true, release=${release})...`)
        try {
          const walletClass = getWalletClass()
          const result = await walletClass.reviewSpendableOutputs(true, release)
          const invalidCount = readCount(result.totalOutputs, 'Invalid outputs')
          setReviewResults({ total: invalidCount, invalid: invalidCount })
          if (invalidCount === 0) {
            addLog('All spendable outputs verified successfully. No invalid outputs found')
            toast.success('All outputs are valid.')
          } else {
            addLog(`Found ${invalidCount} invalid output(s)${release ? ', marked as unspendable' : ''}`)
            toast[release ? 'success' : 'warning'](
              release
                ? `Released ${invalidCount} invalid output(s)`
                : `Found ${invalidCount} invalid output(s). To fix this, review again and release invalid outputs.`
            )
          }
        } catch (e: any) {
          const msg = e?.message || String(e)
          addLog(`Review failed: ${msg}`)
          toast.error("Couldn't review outputs")
        } finally {
          setLoading(false)
        }
      }
    )
  }, [confirm, closeConfirmation, getWalletClass, addLog])

  // --- Reset Change Parameters ---
  const resetChangeParams = useCallback(async () => {
    if (mutationLock.current) return
    mutationLock.current = true
    let release: (() => void) | undefined
    try {
      release = beginUserWalletOperation()
      setLoading(true)
      addLog('Resetting wallet change parameters to defaults (count=144, satoshis=32)...')
      const walletClass = getWalletClass()
      await walletClass.setWalletChangeParams(144, 32)
      addLog('Change parameters reset successfully')
      toast.success('Change settings reset to defaults.')
    } catch (e: any) {
      const msg = e?.message || String(e)
      addLog(`Failed to reset change parameters: ${msg}`)
      toast.error("Couldn't reset change settings")
    } finally {
      release?.()
      mutationLock.current = false
      setLoading(false)
    }
  }, [getWalletClass, addLog])

  const getStatusColor = (status: string): 'error' | 'warning' | 'info' | 'default' => {
    switch (status) {
      case 'failed': return 'error'
      case 'unsigned': return 'warning'
      case 'unprocessed': return 'warning'
      case 'nosend': return 'info'
      default: return 'default'
    }
  }

  return (
    <Paper component="section" aria-labelledby="wallet-diagnosis-heading" elevation={0} sx={{ p: 3, bgcolor: 'background.paper', mb: 4, borderRadius: 4 }}>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
        <Typography id="wallet-diagnosis-heading" variant="h4" component="h2">
          {t('wallet_diagnosis_title')}
        </Typography>
<Button
          size="small"
          endIcon={<ChevronDownIcon sx={{ transition: 'transform 200ms', transform: expanded ? 'rotate(180deg)' : 'none' }} />}
          sx={{ borderRadius: 999, px: 1.75, color: 'text.primary', bgcolor: theme => theme.tokens.fillSecondary, '&:hover': { bgcolor: theme => theme.tokens.fill } }}
          aria-expanded={expanded}
          aria-controls="wallet-diagnosis-panel"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? t('wallet_diagnosis_hide_tools') : t('wallet_diagnosis_show_tools')}
        </Button>
      </Box>

      <Typography variant="body2" color="text.secondary" sx={{ mt: -1, mb: 2, maxWidth: '68ch', textWrap: 'pretty' }}>{t('wallet_diagnosis_info_alert')}</Typography>

      {loading && (
        <Box sx={{ width: '100%', mb: 2 }}>
          <LinearProgress aria-label={t('a11y_settings_diagnosis_working')} />
        </Box>
      )}

      <Collapse in={expanded} id="wallet-diagnosis-panel">
        {/* --- Run Diagnosis --- */}
        <Box sx={{ mt: 2 }}>
          <Typography variant="h6" component="h3" sx={{ mb: 1.5 }}>{t('wallet_diagnosis_quick_scan')}</Typography>
          <Button
            variant="contained"
            onClick={runDiagnosis}
            disabled={loading}
            sx={{ mb: 2 }}
          >
            {loading ? t('wallet_diagnosis_scanning') : t('wallet_diagnosis_run')}
          </Button>

          {diagnosis && (
            <Box role="status" sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
              <Chip
                label={`Failed: ${diagnosis.failedCount}`}
                color={diagnosis.failedCount > 0 ? 'error' : 'default'}
                variant="outlined"
              />
              <Chip
                label={`Unsigned: ${diagnosis.unsignedCount}`}
                color={diagnosis.unsignedCount > 0 ? 'warning' : 'default'}
                variant="outlined"
              />
              <Chip
                label={`Unprocessed: ${diagnosis.unprocessedCount}`}
                color={diagnosis.unprocessedCount > 0 ? 'warning' : 'default'}
                variant="outlined"
              />
              <Chip
                label={`NoSend: ${diagnosis.nosendCount}`}
                color={diagnosis.nosendCount > 0 ? 'info' : 'default'}
                variant="outlined"
              />
              <Chip
                label={`Outputs: ${diagnosis.spendableOutputs} spendable / ${diagnosis.totalOutputs} total`}
                color="info"
                variant="outlined"
              />
            </Box>
          )}
        </Box>

        <Divider sx={{ my: 3 }} />

        {/* --- Failed & Stuck Transactions --- */}
        <Box>
          <Typography variant="h6" component="h3" sx={{ mb: 1.5 }}>{t('wallet_diagnosis_failed_stuck_title')}</Typography>
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mb: 2 }}>
            <Button
              variant="outlined"
              onClick={loadProblematicActions}
              disabled={loading}
              size="small"
            >
              {t('wallet_diagnosis_load_transactions')}
            </Button>
            {actions.some(a => a.status === 'failed') && (
              <Button
                variant="outlined"
                color="warning"
                onClick={attemptRecovery}
                disabled={loading}
                size="small"
              >
                {t('wallet_diagnosis_attempt_recovery', { count: actions.filter(a => a.status === 'failed').length })}
              </Button>
            )}
            {actions.some(a => a.status === 'nosend') && (
              <Button
                variant="outlined"
                color="error"
                onClick={abortNosendActions}
                disabled={loading}
                size="small"
              >
                {t('wallet_diagnosis_abort_nosend', { count: actions.filter(a => a.status === 'nosend').length })}
              </Button>
            )}
          </Box>

          {actions.length > 0 && (
            <Box component="ul" tabIndex={0} aria-label={t('wallet_diagnosis_failed_stuck_title')} sx={{
              listStyle: 'none',
              m: 0,
              maxHeight: 300,
              overflowY: 'auto',
              bgcolor: theme => theme.tokens.fillTertiary,
              borderRadius: 3,
              p: 1,
            }}>
              {actions.map((action, idx) => (
                <Box
                  component="li"
                  key={`${action.txid}-${idx}`}
                  sx={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: 1,
                    py: 0.5,
                    px: 1,
                    position: 'relative',
                    // Inset hairline between rows, from the row's text edge.
                    '&:not(:last-child)::after': { content: '""', position: 'absolute', bottom: 0, left: theme => theme.spacing(1), right: 0, height: '1px', bgcolor: 'divider', pointerEvents: 'none' },
                  }}
                >
                  <Chip
                    label={action.status}
                    color={getStatusColor(action.status)}
                    size="small"
                    sx={{ minWidth: 90 }}
                  />
                  <Typography
                    variant="caption"
                    sx={{ fontFamily: theme => theme.fonts.mono, minWidth: 120 }}
                    title={action.txid}
                  >
                    <span aria-hidden="true">{action.txid.substring(0, 16)}...</span>
                    <Box component="span" sx={visuallyHidden}>{action.txid}</Box>
                  </Typography>
                  <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap title={action.description}>
                    {action.description}
                  </Typography>
                  <Typography variant="body2" sx={{ minWidth: 80, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                    {action.satoshis} sat
                  </Typography>
                  {(action.status === 'unsigned' || action.status === 'unprocessed') && (
                    <Button
                      size="small"
                      color="error"
                      variant="text"
                      onClick={() => abortStuckAction(action.txid)}
                      disabled={loading}
                      aria-label={t('a11y_settings_abort_named', { action: t('wallet_diagnosis_abort'), id: action.txid.substring(0, 16) })}
                    >
                      {t('wallet_diagnosis_abort')}
                    </Button>
                  )}
                </Box>
              ))}
            </Box>
          )}

          {actions.length === 0 && (actionsChecked ? (
            <EmptyState compact art={<HealthyArt scale={0.75} />} title={t('wallet_diagnosis_no_problem_transactions')} body={t('wallet_diagnosis_no_problem_transactions_body')} headingComponent="h4" />
          ) : (
            <Typography variant="body2" color="textSecondary" sx={{ fontStyle: 'italic' }}>
              {t('wallet_diagnosis_load_transactions_hint')}
            </Typography>
          ))}
        </Box>

        <Divider sx={{ my: 3 }} />

        {/* --- Output Validation --- */}
        <Box>
          <Typography variant="h6" component="h3" sx={{ mb: 1.5 }}>{t('wallet_diagnosis_output_validation')}</Typography>
          <Button
            variant="outlined"
            onClick={loadOutputs}
            disabled={loading}
            size="small"
            sx={{ mb: 2 }}
          >
            {t('wallet_diagnosis_scan_outputs')}
          </Button>

          {outputs && (
            <>
              <Box role="status" sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mb: 1 }}>
                <Chip
                  label={`Spendable: ${outputs.outputs.filter(o => o.spendable).length}`}
                  color="success"
                  variant="outlined"
                  size="small"
                />
                <Chip
                  label={`Locked: ${outputs.outputs.filter(o => !o.spendable).length}`}
                  color="warning"
                  variant="outlined"
                  size="small"
                />
                <Chip
                  label={`Total: ${outputs.totalOutputs}`}
                  color="info"
                  variant="outlined"
                  size="small"
                />
              </Box>

              <Box component="ul" tabIndex={0} aria-label={t('wallet_diagnosis_output_validation')} sx={{
                listStyle: 'none',
                m: 0,
                maxHeight: 200,
                overflowY: 'auto',
                bgcolor: theme => theme.tokens.fillTertiary,
                borderRadius: 3,
                p: 1,
              }}>
                {outputs.outputs.map((output, idx) => (
                  <Box
                    component="li"
                    key={`${output.outpoint}-${idx}`}
                    sx={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      gap: 1,
                      py: 0.5,
                      px: 1,
                      position: 'relative',
                      // Inset hairline between rows, from the row's text edge.
                      '&:not(:last-child)::after': { content: '""', position: 'absolute', bottom: 0, left: theme => theme.spacing(1), right: 0, height: '1px', bgcolor: 'divider', pointerEvents: 'none' },
                    }}
                  >
                    <Chip
                      label={output.spendable ? 'spendable' : 'locked'}
                      color={output.spendable ? 'success' : 'warning'}
                      size="small"
                      sx={{ minWidth: 80 }}
                    />
                    <Typography
                      variant="caption"
                      sx={{ fontFamily: theme => theme.fonts.mono, flex: 1, minWidth: 0 }}
                      noWrap
                      title={String(output.outpoint)}
                    >
                      <span aria-hidden="true">{String(output.outpoint).substring(0, 24)}...</span>
                      <Box component="span" sx={visuallyHidden}>{String(output.outpoint)}</Box>
                    </Typography>
                    <Typography variant="body2" sx={{ minWidth: 80, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                      {output.satoshis} sat
                    </Typography>
                    <Button
                      size="small"
                      color="error"
                      variant="text"
                      onClick={() => relinquishOutput(String(output.outpoint))}
                      disabled={loading}
                      aria-label={t('a11y_settings_relinquish_named', { action: t('wallet_diagnosis_relinquish'), id: String(output.outpoint).substring(0, 24) })}
                    >
                      {t('wallet_diagnosis_relinquish')}
                    </Button>
                  </Box>
                ))}
              </Box>
            </>
          )}

          {!outputs && (
            <Typography variant="body2" color="textSecondary" sx={{ fontStyle: 'italic' }}>
              {t('wallet_diagnosis_scan_outputs_hint')}
            </Typography>
          )}
        </Box>

        <Divider sx={{ my: 3 }} />

        {/* --- Review Spendable Outputs --- */}
        <Box>
          <Typography variant="h6" component="h3" sx={{ mb: 1 }}>{t('wallet_diagnosis_review_spendable_title')}</Typography>
          <Typography variant="body2" color="textSecondary" sx={{ mb: 2 }}>
            {t('wallet_diagnosis_review_spendable_description')}
          </Typography>

          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mb: 2 }}>
            <Button
              variant="outlined"
              onClick={() => reviewSpendableOutputs(false)}
              disabled={loading}
              size="small"
            >
              {t('wallet_diagnosis_scan_only')}
            </Button>
            <Button
              variant="contained"
              color="warning"
              onClick={() => reviewSpendableOutputs(true)}
              disabled={loading}
              size="small"
            >
              {t('wallet_diagnosis_review_release_invalid')}
            </Button>
          </Box>

          {reviewResults && (
            <Alert severity={reviewResults.invalid > 0 ? 'warning' : 'success'} sx={{ mb: 1 }}>
              {reviewResults.invalid === 0
                ? t('wallet_diagnosis_all_outputs_valid')
                : t('wallet_diagnosis_invalid_outputs_found', { count: reviewResults.invalid })}
            </Alert>
          )}
        </Box>

        <Divider sx={{ my: 3 }} />

        {/* --- Data Cleanup --- */}
        <Box>
          <Typography variant="h6" component="h3" sx={{ mb: 1 }}>{t('wallet_diagnosis_data_cleanup_title')}</Typography>
          <Typography variant="body2" color="textSecondary" sx={{ mb: 2 }}>
            {t('wallet_diagnosis_data_cleanup_description')}
          </Typography>
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
            <Button
              variant="contained"
              color="error"
              onClick={runCleanup}
              disabled={loading}
            >
              {loading ? t('wallet_diagnosis_cleaning') : t('wallet_diagnosis_run_cleanup')}
            </Button>
            <Button
              variant="outlined"
              color="warning"
              onClick={resetChangeParams}
              disabled={loading}
            >
              {t('wallet_diagnosis_reset_change_params')}
            </Button>
          </Box>
          <Typography variant="body2" color="textSecondary" sx={{ mt: 1, fontStyle: 'italic' }}>
            {t('wallet_diagnosis_reset_change_params_hint')}
          </Typography>
        </Box>

        <Divider sx={{ my: 3 }} />

        {/* --- Operation Log --- */}
        <Box>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
            <Typography id="wallet-diagnosis-log-heading" variant="h6" component="h3">{t('wallet_diagnosis_operation_log')}</Typography>
            {operationLog.length > 0 && (
              <Button
                size="small"
                onClick={() => setOperationLog([])}
              >
                {t('wallet_diagnosis_clear_log')}
              </Button>
            )}
          </Box>
          <Box role="log" aria-live="polite" aria-labelledby="wallet-diagnosis-log-heading" tabIndex={0} sx={{
            maxHeight: 200,
            overflowY: 'auto',
            bgcolor: 'action.hover',
            p: 2,
            borderRadius: 1,
            typography: 'caption',
            fontFamily: theme => theme.fonts.mono,
          }}>
            {operationLog.length === 0 ? (
              <Typography variant="caption" component="p" color="textSecondary">
                {t('wallet_diagnosis_no_operations')}
              </Typography>
            ) : (
              operationLog.map((log, idx) => (
                <Box key={idx} sx={{ mb: 0.25 }}>
                  {log}
                </Box>
              ))
            )}
          </Box>
        </Box>
      </Collapse>

      {/* --- Confirmation Dialog --- */}
      <Dialog open={confirmation.open} onClose={closeConfirmation} aria-labelledby="wallet-diagnosis-confirm-title">
        <DialogTitle id="wallet-diagnosis-confirm-title">{confirmation.title}</DialogTitle>
        <DialogContent>
          <Typography variant="body1">
            {confirmation.message}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={closeConfirmation}>
            {t('wallet_diagnosis_cancel')}
          </Button>
          <Button
            onClick={confirmation.onConfirm}
            color="error"
            variant="contained"
          >
            {t('wallet_diagnosis_confirm')}
          </Button>
        </DialogActions>
      </Dialog>
    </Paper>
  )
}

export default WalletDiagnosis
