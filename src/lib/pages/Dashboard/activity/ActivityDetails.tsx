/**
 * One action's details, after Revolut's transaction sheet: the amount and what it was first,
 * then where it stands in plain words (is it confirmed? is it final?), then the transaction ID
 * to copy or look up. Rarely needed technical fields wait behind "Technical details".
 *
 * For a payment this wallet sent, the network fee it paid (read when the sheet opens: one
 * listActions call for this action, activity/actionFee.ts). Any transaction can carry a private
 * note, kept on this computer only (activity/actionNotes.ts); it shows on the row and search finds it.
 */
import { useContext, useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react'
import { visuallyHidden } from '@mui/utils'
import type { WalletAction } from '@bsv/sdk'
import { Box, Button, ButtonBase, Collapse, Stack, TextField, Typography } from '@mui/material'
import { toast } from '../../../utils/toast'
import { alpha } from '@mui/material/styles'
import { useTranslation } from 'react-i18next'
import BottomSheet from '../../../components/BottomSheet'
import { AlertCircleOutlineIcon, CheckmarkCircleOutlineIcon, ChevronDownIcon, CopyOutlineIcon, OpenOutlineIcon, RefreshIcon, SyncOutlineIcon, PersonAddOutlineIcon } from '../../../components/icons'
import { WALLET_REFRESH_EVENT } from '../useWalletRefresh'
import { wocExplorerBase, type Chain } from '../../../utils/woc'
import { ActivityAmount, TxFace, canSaveContact, saveContactFrom, useActionWho, whoName } from './ActivityParts'
import { useHistory } from 'react-router-dom'
import { activityDirection, activityState, fallbackTitleKey, knownDescriptionKey, shortTxid, statusKeys } from './activityModel'
import AmountDisplay from '../../../components/AmountDisplay'
import { WalletContext } from '../../../WalletContext'
import { readActionFee } from './actionFee'
import { cleanNote, NOTE_MAX } from './actionNotes'
import { useActionNotes } from './useActionNotes'

/** `time`: when the action was made (ms), when the list knows; it lets the fee be read in one call. */
export function ActivityDetails({ action, onClose, masked, chain, time }: { action: WalletAction | null; onClose: () => void; masked: boolean; chain: Chain; time?: number }) {
  const { t } = useTranslation()
  const explorer = chain !== 'ttn' && chain !== 'tstn'
  return (
    <BottomSheet open={!!action} onClose={onClose} title={t('activity_menu_details')} actions={action && <DetailsActions action={action} explorer={explorer} chain={chain} onClose={onClose} />}>
      {action && <DetailsBody key={`${action.txid}-${action.status}`} action={action} masked={masked} explorer={explorer} chain={chain} time={time} />}
    </BottomSheet>
  )
}

function DetailsBody({ action, masked, explorer, chain, time }: { action: WalletAction; masked: boolean; explorer: boolean; chain: Chain; time?: number }) {
  const { t } = useTranslation()
  const fee = useActionFee(action, time)
  const [technical, setTechnical] = useState(false)
  const technicalId = useId()
  const who = useActionWho()(action)
  const direction = activityDirection(action)
  const state = activityState(action.status)
  const keys = statusKeys(action.status)
  const directionKey = direction === 'in' ? 'activity_v2_direction_in' : direction === 'out' ? 'activity_v2_direction_out' : 'activity_v2_direction_neutral'
  const known = knownDescriptionKey(action.description)
  const description = known ? t(known) : action.description || t(fallbackTitleKey(action))
  const directionWord = t(directionKey)
  const subtitle = [description.toLowerCase().includes(directionWord.toLowerCase()) ? '' : directionWord, whoName(who)].filter(Boolean).join(' · ')
  const StateIcon = state === 'confirmed' ? CheckmarkCircleOutlineIcon : state === 'failed' ? AlertCircleOutlineIcon : SyncOutlineIcon
  const technicalRows: [string, string][] = [
    [t('activity_v2_tech_status'), action.status],
    [t('activity_v2_tech_version'), String(action.version)],
    [t('activity_v2_tech_locktime'), String(action.lockTime)],
    ...(action.inputs ? [[t('activity_v2_tech_inputs'), String(action.inputs.length)] as [string, string]] : []),
    ...(action.outputs ? [[t('activity_v2_tech_outputs'), String(action.outputs.length)] as [string, string]] : []),
    ...(action.labels?.length ? [[t('activity_v2_tech_labels'), action.labels.filter(label => !/^action time /.test(label)).join(', ')] as [string, string]] : []),
  ]

  return (
    <Stack gap={3} sx={{ pt: 1 }}>
      <Stack alignItems="center" gap={1.5} sx={{ textAlign: 'center' }}>
        <TxFace action={action} who={who} size={56} />
        <Box>
          <Typography variant="h2" component="p"><ActivityAmount action={action} masked={masked} /></Typography>
          {/* Direction and who, without repeating the description ("Received" over "Received BSV at address"). */}
          {subtitle && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{subtitle}</Typography>}
        </Box>
        <Typography sx={{ maxWidth: '40ch', textWrap: 'balance', overflowWrap: 'anywhere' }}>{description}</Typography>
      </Stack>

      <Stack direction="row" gap={1.5} alignItems="center" sx={{
        p: 2, borderRadius: 3,
        bgcolor: theme => state === 'failed' ? alpha(theme.tokens.error, 0.08) : state === 'pending' ? alpha(theme.tokens.warning, 0.08) : theme.tokens.surfaceSunken,
      }}>
        {/* As tall as the title and its explanation together. */}<StateIcon aria-hidden="true" sx={{ fontSize: 40, flexShrink: 0, color: theme => state === 'failed' ? theme.tokens.error : state === 'pending' ? theme.tokens.warning : theme.tokens.success }} />
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="subtitle2">{keys ? t(keys.label) : action.status}</Typography>
          {keys && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>{t(keys.explain)}</Typography>}
        </Box>
      </Stack>

      {/* What sending it cost: only for payments this wallet paid for. */}
      {fee !== null && <Stack direction="row" justifyContent="space-between" alignItems="baseline" gap={2} sx={{ px: 2, py: 1.5, borderRadius: 3, bgcolor: theme => theme.tokens.fillTertiary }}>
        <Typography variant="body2" color="text.secondary">{t('actcon_fee_label')}</Typography>
        <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>{masked ? <Box component="span" role="img" aria-label={t('home_balance_hidden')}>•••</Box> : <AmountDisplay>{fee}</AmountDisplay>}</Typography>
      </Stack>}

      {action.txid && <NoteField txid={action.txid} />}

      {/* The whole row copies the ID (with a toast); the middle is trimmed, the full ID is in the tooltip. */}
      {action.txid && <ButtonBase onClick={() => void copyTxid(action.txid, t)} title={action.txid}
        sx={{ width: '100%', justifyContent: 'space-between', gap: 2, px: 2, py: 1.5, borderRadius: 3, textAlign: 'left', bgcolor: theme => theme.tokens.fillTertiary, transition: 'background-color 120ms',
          '&:hover': { bgcolor: theme => theme.tokens.fillSecondary }, '&:active': { bgcolor: theme => theme.tokens.fill },
          '&.Mui-focusVisible': { outline: '2px solid', outlineColor: theme => theme.tokens.focusRing, outlineOffset: 2 } }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="caption" color="text.secondary" component="span" sx={{ display: 'block' }}><Box component="span" sx={visuallyHidden}>{t('activity_v2_copy_prefix')} </Box>{t('activity_v2_txid')}</Typography>
          <Typography variant="body2" component="span" sx={{ display: 'block', mt: 0.25, fontFamily: theme => theme.fonts.mono, whiteSpace: 'nowrap' }}>{shortTxid(action.txid, 12, 12)}</Typography>
        </Box>
        <CopyOutlineIcon aria-hidden="true" sx={{ fontSize: 18, color: 'text.secondary', flexShrink: 0 }} />
      </ButtonBase>}

      <Box sx={{ textAlign: 'center' }}>
        <Button size="small" color="inherit" aria-expanded={technical} aria-controls={technicalId} onClick={() => setTechnical(open => !open)}
          endIcon={<ChevronDownIcon sx={{ transition: 'transform 160ms', transform: technical ? 'rotate(180deg)' : 'none', '@media (prefers-reduced-motion: reduce)': { transition: 'none' } }} />}
          sx={{ color: 'text.secondary' }}>
          {t('activity_v2_tech_toggle')}
        </Button>
        <Collapse in={technical} id={technicalId}>
          <Box component="dl" sx={{ m: 0, mt: 1, textAlign: 'left', display: 'grid', gridTemplateColumns: 'max-content 1fr', columnGap: 3, rowGap: 1 }}>
            {technicalRows.map(([label, value]) => <Box key={label} sx={{ display: 'contents' }}>
              <Typography component="dt" variant="body2" color="text.secondary">{label}</Typography>
              <Typography component="dd" variant="body2" sx={{ m: 0, fontFamily: theme => theme.fonts.mono, overflowWrap: 'anywhere' }}>{value}</Typography>
            </Box>)}
          </Box>
        </Collapse>
      </Box>
    </Stack>
  )
}

/** The fee of a payment this wallet sent, read once when the sheet opens; null until known or when there is none. */
function useActionFee(action: WalletAction, time?: number): number | null {
  const { managers, adminOriginator } = useContext(WalletContext)
  const wallet = managers.permissionsManager
  const [fee, setFee] = useState<number | null>(null)
  useEffect(() => {
    if (!wallet || !action.txid || !action.isOutgoing || activityDirection(action) === 'in') return
    let alive = true
    readActionFee(wallet, adminOriginator, action, time).then(value => { if (alive) setFee(value) }).catch(() => { /* no fee shown */ })
    return () => { alive = false }
  }, [wallet, adminOriginator, action.txid]) // eslint-disable-line react-hooks/exhaustive-deps
  return fee
}

/**
 * A private note on this transaction: saved on Enter or when the field loses focus (and when the
 * sheet closes with a change typed), on this computer only. Saving is announced.
 */
function NoteField({ txid }: { txid: string }) {
  const { t } = useTranslation()
  const { noteOf, setNote, ready } = useActionNotes()
  const saved = noteOf(txid)
  const [draft, setDraft] = useState(saved)
  const [said, setSaid] = useState('')
  const hintId = useId()
  // The latest typing and saving, for saving on the way out (the sheet can close without a blur).
  const latest = useRef({ draft, saved, setNote })
  latest.current = { draft, saved, setNote }
  useEffect(() => { setDraft(saved) }, [saved])
  useEffect(() => () => {
    const { draft: left, saved: before, setNote: keep } = latest.current
    if (cleanNote(left) !== before) { try { keep(txid, left) } catch { /* storage blocked: nothing to keep it in */ } }
  }, [txid])
  const commit = () => {
    const next = cleanNote(draft)
    setDraft(next)
    if (next === saved) return
    try { setNote(txid, next); setSaid(next ? t('actcon_note_saved') : t('actcon_note_removed')) }
    catch { toast.error(t('actcon_note_failed')) }
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); commit() }
  }
  return <Box>
    <TextField fullWidth size="small" label={t('actcon_note_label')} placeholder={t('actcon_note_placeholder')} value={draft} disabled={!ready}
      onChange={event => { setDraft(event.target.value); setSaid('') }} onBlur={(_event: FocusEvent) => commit()} onKeyDown={onKeyDown}
      inputProps={{ maxLength: NOTE_MAX, 'aria-describedby': hintId, enterKeyHint: 'done' }} />
    <Typography id={hintId} variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75, px: 0.25 }}>{t('actcon_note_hint')}</Typography>
    <Box role="status" sx={visuallyHidden}>{said}</Box>
  </Box>
}

/**
 * The sheet's action row: Add to contacts first when there is someone to save (the one solid
 * button), then looking it up on the block explorer and checking a pending one again. The ID row
 * above copies; × and Esc close.
 */
function DetailsActions({ action, explorer, chain, onClose }: { action: WalletAction; explorer: boolean; chain: Chain; onClose: () => void }) {
  const { t } = useTranslation()
  const pending = activityState(action.status) === 'pending'
  const history = useHistory()
  const who = useActionWho()(action)
  const [finding, setFinding] = useState(false)
  // Equal widths across the row: Add to contacts first (the one solid button, when there is someone
  // to save), then the transaction's own actions. No Close: × and Esc close the sheet.
  const button = { flex: '1 1 0', minWidth: 140 } as const
  const addContact = () => { setFinding(true); void saveContactFrom(action, who, chain, path => { onClose(); history.push(path) }).then(found => { if (!found) toast.error(t('activity_quick_payer_unknown')) }).finally(() => setFinding(false)) }
  return <Stack direction="row" gap={1} flexWrap="wrap" sx={{ width: '100%' }}>
    {canSaveContact(who) && <Button size="large" variant="contained" startIcon={<PersonAddOutlineIcon />} disabled={finding} onClick={addContact} sx={button}>{t('contacts_save_to')}</Button>}
    {action.txid && explorer && <Button size="large" variant="outlined" startIcon={<OpenOutlineIcon />} href={`${wocExplorerBase(chain)}/tx/${action.txid}`} target="_blank" rel="noopener noreferrer" sx={button}>{t('activity_v2_whatsonchain')}</Button>}
    {pending && <Button size="large" variant="outlined" startIcon={<RefreshIcon />} onClick={() => window.dispatchEvent(new CustomEvent(WALLET_REFRESH_EVENT))} sx={button}>{t('activity_v2_check_again')}</Button>}
  </Stack>
}

/** Copies a transaction ID and says so in a toast (the toast is announced to screen readers). */
async function copyTxid(txid: string, t: (key: string) => string) {
  try { await navigator.clipboard.writeText(txid); toast.success(t('activity_v2_txid_copied')) }
  catch { toast.error(t('copy_failed')) }
}
