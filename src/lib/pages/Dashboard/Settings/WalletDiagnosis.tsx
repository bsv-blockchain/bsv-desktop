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
import { PROBLEM_STATUSES, canCancelStatus } from '../activity/stuckPayment'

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
    if (!rawWallet) throw new Error(t('i18nfix_diag_wallet_unavailable'))
    return rawWallet
  }, [rawWallet, t])

  const getWalletClass = useCallback((): Wallet => {
    const wallet = getWallet()
    if (!(wallet instanceof Wallet)) {
      throw new Error(t('i18nfix_diag_needs_direct_access'))
    }
    return wallet
  }, [getWallet, t])

  const confirm = useCallback((title: string, message: string, onConfirm: () => void | Promise<void>) => {
    setConfirmation({ open: true, title, message, onConfirm: async () => {
      if (mutationLock.current) return
      mutationLock.current = true
      let release: (() => void) | undefined
      try {
        release = beginUserWalletOperation()
        await onConfirm()
      } catch (error) { toast.error(error.message || t('i18nfix_diag_start_failed')) }
      finally { release?.(); mutationLock.current = false }
    } })
  }, [t])

  const closeConfirmation = useCallback(() => {
    setConfirmation({ open: false, title: '', message: '', onConfirm: () => {} })
  }, [])

  // --- Run Diagnosis ---
  const runDiagnosis = useCallback(async () => {
    setLoading(true)
    addLog(t('i18nfix_diag_log_starting'))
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
        addLog(t('i18nfix_diag_log_list_actions_warning', { error: e?.message || String(e) }))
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
        addLog(t('i18nfix_diag_log_query_outputs_warning', { error: e instanceof Error ? e.message : String(e) }))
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
      addLog(t('i18nfix_diag_log_complete', { failed: results.failedCount, unsigned: results.unsignedCount, unprocessed: results.unprocessedCount, nosend: results.nosendCount }))
      addLog(t('i18nfix_diag_log_outputs', { spendable: results.spendableOutputs, total: results.totalOutputs }))
      toast.success(t('i18nfix_diag_complete_toast'))
    } catch (e: any) {
      const msg = e?.message || String(e)
      addLog(t('i18nfix_diag_log_failed', { error: msg }))
      toast.error(t('i18nfix_diag_failed_toast'))
    } finally {
      setLoading(false)
    }
  }, [getWallet, getWalletClass, addLog, t])

  // --- Load Failed & Stuck Transactions ---
  const loadProblematicActions = useCallback(async () => {
    setLoading(true)
    addLog(t('i18nfix_diag_log_loading_transactions'))
    try {
      const wallet = getWallet()

      const results = await wallet.listActions({
        labels: [],
        limit: 1000,
        offset: 0,
      })

      const filteredActions = (results.actions || []).filter(
        a => PROBLEM_STATUSES.includes(a.status || '')
      )

      const items: ActionItem[] = filteredActions.map(a => ({
        txid: a.txid || 'unknown',
        description: a.description || t('a11y_no_description'),
        status: a.status || 'unknown',
        satoshis: a.satoshis || 0,
        labels: a.labels || [],
      }))

      setActions(items)
      setActionsChecked(true)
      addLog(t('i18nfix_diag_log_found_transactions', { count: items.length }))
    } catch (e: any) {
      const msg = e?.message || String(e)
      addLog(t('i18nfix_diag_log_load_transactions_failed', { error: msg }))
      toast.error(t('i18nfix_diag_load_transactions_toast'))
    } finally {
      setLoading(false)
    }
  }, [getWallet, addLog, t])

  // --- Abort a stuck transaction (what abortAction takes: unsigned, nosend, unprocessed; activity/stuckPayment.ts) ---
  const abortStuckAction = useCallback((txid: string) => {
    confirm(
      t('i18nfix_diag_abort_title'),
      t('i18nfix_diag_abort_message', { id: txid.substring(0, 16) }),
      async () => {
        closeConfirmation()
        setLoading(true)
        addLog(t('i18nfix_diag_log_aborting', { id: txid.substring(0, 16) }))
        try {
          const wallet = getWallet()
          await wallet.abortAction({ reference: txid })
          addLog(t('i18nfix_diag_log_aborted', { id: txid.substring(0, 16) }))
          toast.success(t('i18nfix_diag_aborted_toast'))
          setActions(prev => prev.filter(a => a.txid !== txid))
        } catch (e: any) {
          const msg = e?.message || String(e)
          addLog(t('i18nfix_diag_log_abort_failed', { error: msg }))
          toast.error(t('i18nfix_diag_abort_failed_toast'))
        } finally {
          setLoading(false)
        }
      }
    )
  }, [confirm, closeConfirmation, getWallet, addLog, t])

  // --- Attempt recovery of failed actions ---
  const attemptRecovery = useCallback(() => {
    confirm(
      t('i18nfix_diag_recover_title'),
      t('i18nfix_diag_recover_message'),
      async () => {
        closeConfirmation()
        setLoading(true)
        addLog(t('i18nfix_diag_log_recovering'))
        try {
          const walletClass = getWalletClass()
          const baseArgs: ListActionsArgs = { labels: [], limit: 100, offset: 0 }
          const result = await walletClass.listFailedActions(baseArgs, true)
          const count = result.totalActions || 0
          addLog(t('i18nfix_diag_log_recovery_queued', { count }))
          toast.success(t('i18nfix_diag_log_recovery_queued', { count }))
        } catch (e: any) {
          const msg = e?.message || String(e)
          addLog(t('i18nfix_diag_log_recovery_failed', { error: msg }))
          toast.error(t('i18nfix_diag_recovery_failed_toast'))
        } finally {
          setLoading(false)
        }
      }
    )
  }, [confirm, closeConfirmation, getWalletClass, addLog, t])

  // --- Abort nosend actions ---
  const abortNosendActions = useCallback(() => {
    confirm(
      t('i18nfix_diag_abort_nosend_title'),
      t('i18nfix_diag_abort_nosend_message'),
      async () => {
        closeConfirmation()
        setLoading(true)
        addLog(t('i18nfix_diag_log_aborting_nosend'))
        try {
          const walletClass = getWalletClass()
          const baseArgs: ListActionsArgs = { labels: [], limit: 100, offset: 0 }
          const result = await walletClass.listNoSendActions(baseArgs, true)
          const count = result.totalActions || 0
          addLog(t('i18nfix_diag_log_aborted_nosend', { count }))
          toast.success(t('i18nfix_diag_log_aborted_nosend', { count }))
          setActions(prev => prev.filter(a => a.status !== 'nosend'))
        } catch (e: any) {
          const msg = e?.message || String(e)
          addLog(t('i18nfix_diag_log_abort_nosend_failed', { error: msg }))
          toast.error(t('i18nfix_diag_abort_nosend_failed_toast'))
        } finally {
          setLoading(false)
        }
      }
    )
  }, [confirm, closeConfirmation, getWalletClass, addLog, t])

  // --- Load Outputs ---
  const loadOutputs = useCallback(async () => {
    setLoading(true)
    addLog(t('i18nfix_diag_log_scanning_outputs'))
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
      addLog(t('i18nfix_diag_log_found_outputs', { total: view.totalOutputs, spendable }))
    } catch (e: any) {
      const msg = e?.message || String(e)
      addLog(t('i18nfix_diag_log_load_outputs_failed', { error: msg }))
      toast.error(t('i18nfix_diag_load_outputs_toast'))
    } finally {
      setLoading(false)
    }
  }, [getWallet, addLog, t])

  // --- Relinquish Output ---
  const relinquishOutput = useCallback((outpoint: string) => {
    confirm(
      t('i18nfix_diag_relinquish_title'),
      t('i18nfix_diag_relinquish_message', { id: outpoint.substring(0, 20) }),
      async () => {
        closeConfirmation()
        setLoading(true)
        addLog(t('i18nfix_diag_log_relinquishing', { id: outpoint.substring(0, 20) }))
        try {
          const wallet = getWallet()
          await wallet.relinquishOutput({ basket: 'default', output: outpoint })
          addLog(t('i18nfix_diag_log_relinquished', { id: outpoint.substring(0, 20) }))
          toast.success(t('i18nfix_diag_relinquished_toast'))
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
          addLog(t('i18nfix_diag_log_relinquish_failed', { error: msg }))
          toast.error(t('i18nfix_diag_relinquish_failed_toast'))
        } finally {
          setLoading(false)
        }
      }
    )
  }, [confirm, closeConfirmation, getWallet, addLog, outputs, t])

  // --- Data Cleanup ---
  const runCleanup = useCallback(() => {
    confirm(
      t('i18nfix_diag_cleanup_title'),
      t('i18nfix_diag_cleanup_message'),
      async () => {
        closeConfirmation()
        setLoading(true)
        addLog(t('i18nfix_diag_log_cleanup_start'))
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
                addLog(t('i18nfix_diag_log_abort_warning', { id: action.txid?.substring(0, 16), error: e?.message || String(e) }))
              }
            }
          }
          addLog(t('i18nfix_diag_log_aborted_stuck', { count: abortedCount }))

          // Abort nosend actions
          try {
            const walletClass = getWalletClass()
            const nosendRes = await walletClass.listNoSendActions({ labels: [], limit: 1000, offset: 0 }, true)
            addLog(t('i18nfix_diag_log_aborted_nosend', { count: nosendRes.totalActions || 0 }))
          } catch (e: any) {
            addLog(t('i18nfix_diag_log_abort_nosend_warning', { error: e?.message || String(e) }))
          }

          toast.success(t('i18nfix_diag_cleanup_toast'))
          addLog(t('i18nfix_diag_log_cleanup_done'))
          setActions([])
          setActionsChecked(true)
        } catch (e: any) {
          const msg = e?.message || String(e)
          addLog(t('i18nfix_diag_log_cleanup_failed', { error: msg }))
          toast.error(t('i18nfix_diag_cleanup_failed_toast'))
        } finally {
          setLoading(false)
        }
      }
    )
  }, [confirm, closeConfirmation, getWallet, getWalletClass, addLog, t])

  // --- Review Spendable Outputs (deep chain sync) ---
  const [reviewResults, setReviewResults] = useState<{ total: number, invalid: number } | null>(null)

  const reviewSpendableOutputs = useCallback((release: boolean) => {
    confirm(
      release ? t('i18nfix_diag_review_release_title') : t('wallet_diagnosis_review_spendable_title'),
      release ? t('i18nfix_diag_review_release_message') : t('i18nfix_diag_review_message'),
      async () => {
        closeConfirmation()
        setLoading(true)
        addLog(t('i18nfix_diag_log_reviewing', { release: String(release) }))
        try {
          const walletClass = getWalletClass()
          const result = await walletClass.reviewSpendableOutputs(true, release)
          const invalidCount = readCount(result.totalOutputs, 'Invalid outputs')
          setReviewResults({ total: invalidCount, invalid: invalidCount })
          if (invalidCount === 0) {
            addLog(t('i18nfix_diag_log_review_ok'))
            toast.success(t('i18nfix_diag_review_ok_toast'))
          } else {
            addLog(t(release ? 'i18nfix_diag_log_review_found_released' : 'i18nfix_diag_log_review_found', { count: invalidCount }))
            toast[release ? 'success' : 'warning'](
              release
                ? t('i18nfix_diag_released_toast', { count: invalidCount })
                : t('i18nfix_diag_found_invalid_toast', { count: invalidCount })
            )
          }
        } catch (e: any) {
          const msg = e?.message || String(e)
          addLog(t('i18nfix_diag_log_review_failed', { error: msg }))
          toast.error(t('i18nfix_diag_review_failed_toast'))
        } finally {
          setLoading(false)
        }
      }
    )
  }, [confirm, closeConfirmation, getWalletClass, addLog, t])

  // --- Reset Change Parameters ---
  const resetChangeParams = useCallback(async () => {
    if (mutationLock.current) return
    mutationLock.current = true
    let release: (() => void) | undefined
    try {
      release = beginUserWalletOperation()
      setLoading(true)
      addLog(t('i18nfix_diag_log_resetting_change'))
      const walletClass = getWalletClass()
      await walletClass.setWalletChangeParams(144, 32)
      addLog(t('i18nfix_diag_log_change_reset'))
      toast.success(t('i18nfix_diag_change_reset_toast'))
    } catch (e: any) {
      const msg = e?.message || String(e)
      addLog(t('i18nfix_diag_log_change_reset_failed', { error: msg }))
      toast.error(t('i18nfix_diag_change_reset_failed_toast'))
    } finally {
      release?.()
      mutationLock.current = false
      setLoading(false)
    }
  }, [getWalletClass, addLog, t])

  // The wallet's status words, in the user's language; an unknown status shows as it is.
  const statusLabel = (status: string): string => {
    switch (status) {
      case 'failed': return t('i18nfix_diag_status_failed')
      case 'unsigned': return t('i18nfix_diag_status_unsigned')
      case 'unprocessed': return t('i18nfix_diag_status_unprocessed')
      case 'nosend': return t('i18nfix_diag_status_nosend')
      default: return status
    }
  }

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
                label={t('i18nfix_diag_chip_failed', { count: diagnosis.failedCount })}
                color={diagnosis.failedCount > 0 ? 'error' : 'default'}
                variant="outlined"
              />
              <Chip
                label={t('i18nfix_diag_chip_unsigned', { count: diagnosis.unsignedCount })}
                color={diagnosis.unsignedCount > 0 ? 'warning' : 'default'}
                variant="outlined"
              />
              <Chip
                label={t('i18nfix_diag_chip_unprocessed', { count: diagnosis.unprocessedCount })}
                color={diagnosis.unprocessedCount > 0 ? 'warning' : 'default'}
                variant="outlined"
              />
              <Chip
                label={t('i18nfix_diag_chip_nosend', { count: diagnosis.nosendCount })}
                color={diagnosis.nosendCount > 0 ? 'info' : 'default'}
                variant="outlined"
              />
              <Chip
                label={t('i18nfix_diag_chip_outputs', { spendable: diagnosis.spendableOutputs, total: diagnosis.totalOutputs })}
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
                    label={statusLabel(action.status)}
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
                  {canCancelStatus(action.status) && (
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
                  label={t('i18nfix_diag_chip_spendable', { count: outputs.outputs.filter(o => o.spendable).length })}
                  color="success"
                  variant="outlined"
                  size="small"
                />
                <Chip
                  label={t('i18nfix_diag_chip_locked', { count: outputs.outputs.filter(o => !o.spendable).length })}
                  color="warning"
                  variant="outlined"
                  size="small"
                />
                <Chip
                  label={t('i18nfix_diag_chip_total', { count: outputs.totalOutputs })}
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
                      label={output.spendable ? t('i18nfix_diag_spendable') : t('i18nfix_diag_locked')}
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
