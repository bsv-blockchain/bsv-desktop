/**
 * One action's details, after Revolut's transaction sheet: the amount and what it was first,
 * then where it stands in plain words (is it confirmed? is it final?), then the transaction ID
 * to copy or look up. Rarely needed technical fields wait behind "Technical details".
 *
 * For a payment this wallet sent, the network fee it paid (read when the sheet opens: one
 * listActions call for this action, activity/actionFee.ts). Any transaction can carry a private
 * note, kept on this computer only (activity/actionNotes.ts); it shows on the row and search finds it.
 *
 * A transaction that moved a collectible shows its picture at the top, with its name and collection,
 * and, while it is still in this wallet, a way to open it in Collectibles (activity/activityCollectibles.ts).
 *
 * A payment of this wallet's that hasn't gone through can be fixed from here: "Send again" posts
 * the same signed payment to the network once more, "Cancel payment" (after a confirmation) gives
 * up on one the network never got. Which payment gets which is activity/stuckPayment.ts.
 */
import { useCallback, useContext, useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react'
import { visuallyHidden } from '@mui/utils'
import type { WalletAction } from '@bsv/sdk'
import { Box, Button, ButtonBase, Collapse, Stack, TextField, Typography } from '@mui/material'
import { toast } from '../../../utils/toast'
import { alpha, type Theme } from '@mui/material/styles'
import { useTranslation } from 'react-i18next'
import BottomSheet from '../../../components/BottomSheet'
import { AlertCircleOutlineIcon, CheckmarkCircleOutlineIcon, ChevronDownIcon, ChevronForwardIcon, CopyOutlineIcon, OpenOutlineIcon, RefreshIcon, SyncOutlineIcon, PersonAddOutlineIcon } from '../../../components/icons'
import CustomDialog from '../../../components/CustomDialog'
import { beginUserWalletOperation } from '../../../services/httpBridgeSession'
import { plainWalletError } from '../../../utils/walletErrors'
import { cancelOutcome, resendOutcomeKey, stuckPaymentActions, type StuckPaymentActions } from './stuckPayment'
import { WALLET_REFRESH_EVENT } from '../useWalletRefresh'
import { wocExplorerBase, type Chain } from '../../../utils/woc'
import { ActivityAmount, FaceBadge, TxFace, canSaveContact, faceBadgeSize, saveContactFrom, useActionWho, whoName } from './ActivityParts'
import { Link as RouterLink, useHistory } from 'react-router-dom'
import { activityApp, activityDirection, activityState, fallbackTitleKey, knownDescriptionKey, shortTxid, statusKeys } from './activityModel'
import AmountDisplay from '../../../components/AmountDisplay'
import AppTile from '../../../components/AppTile'
import { WalletContext } from '../../../WalletContext'
import { feeOf, readActionWithParts } from './actionFee'
import { actionCollectibles, collectibleOfAction, hasCollectibleLabel, type ActionCollectible } from './activityCollectibles'
import { useCollectiblesScope, useStoredCollectible } from './useActionCollectibles'
import CollectibleImage from '../Collectibles/CollectibleImage'
import { cleanNote, NOTE_MAX } from './actionNotes'
import { useActionNotes } from './useActionNotes'

/** `time`: when the action was made (ms), when the list knows; it lets the fee be read in one call. */
export function ActivityDetails({ action, onClose, masked, chain, time }: { action: WalletAction | null; onClose: () => void; masked: boolean; chain: Chain; time?: number }) {
  const { t } = useTranslation()
  const explorer = chain !== 'ttn' && chain !== 'tstn'
  return (
    <BottomSheet open={!!action} onClose={onClose} title={t(action?.satoshis === 0 ? 'activity_details_title' : 'activity_menu_details')} actions={action && <DetailsActions key={`${action.txid}-${action.status}`} action={action} explorer={explorer} chain={chain} onClose={onClose} time={time} />}>
      {action && <DetailsBody key={`${action.txid}-${action.status}`} action={action} masked={masked} explorer={explorer} chain={chain} time={time} onClose={onClose} />}
    </BottomSheet>
  )
}

function DetailsBody({ action, masked, explorer, chain, time, onClose }: { action: WalletAction; masked: boolean; explorer: boolean; chain: Chain; time?: number; onClose: () => void }) {
  const { t } = useTranslation()
  const history = useHistory()
  const { recentApps } = useContext(WalletContext)
  // The app that made it (the permissions manager labels every app's actions): its tile and name, a way to its page.
  const appDomain = activityApp(action)
  const app = appDomain ? recentApps.find(entry => entry.domain.replace(/^https?:\/\//, '').replace(/\/+$/, '') === appDomain) : undefined
  const appName = app?.name || appDomain || ''
  const { fee, collectible } = useActionParts(action, time)
  const stuck = useStuckOffer(action, time)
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
  // Nothing moved (a collectible arriving, a contact saved): what happened is the headline, not "0 sats".
  const nothingMoved = action.satoshis === 0 && direction === 'neutral'
  const subtitle = [nothingMoved || description.toLowerCase().includes(directionWord.toLowerCase()) ? '' : directionWord, whoName(who)].filter(Boolean).join(' · ')
  const StateIcon = state === 'confirmed' ? CheckmarkCircleOutlineIcon : state === 'failed' ? AlertCircleOutlineIcon : SyncOutlineIcon
  // Waiting to confirm is green, as on the row and the face above: all is well. A payment that can be
  // sent again or cancelled says so in words below (stuck_explain_*) and in the buttons, not by colour.
  const stateTone = (theme: Theme) => state === 'failed' ? theme.tokens.error : theme.tokens.success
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
        {collectible ? <CollectibleHero action={action} collectible={collectible} chain={chain} onClose={onClose} /> : <TxFace action={action} who={who} size={56} />}
        <Box>
          {nothingMoved
            ? <Typography variant="h3" component="p" sx={{ maxWidth: '32ch', textWrap: 'balance', overflowWrap: 'anywhere' }}>{description}</Typography>
            : <Typography variant="h2" component="p"><ActivityAmount action={action} masked={masked} /></Typography>}
          {/* Direction and who, without repeating the description ("Received" over "Received BSV at address"). */}
          {subtitle && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{subtitle}</Typography>}
        </Box>
        {!nothingMoved && <Typography sx={{ maxWidth: '40ch', textWrap: 'balance', overflowWrap: 'anywhere' }}>{description}</Typography>}
      </Stack>

      <Stack direction="row" gap={1.5} alignItems="center" sx={{
        p: 2, borderRadius: 3,
        bgcolor: theme => state === 'confirmed' ? theme.tokens.surfaceSunken : alpha(stateTone(theme), 0.08),
      }}>
        {/* As tall as the title and its explanation together. */}<StateIcon aria-hidden="true" sx={{ fontSize: 40, flexShrink: 0, color: stateTone }} />
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="subtitle2">{keys ? t(keys.label) : action.status}</Typography>
          {keys && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>{t(keys.explain)}</Typography>}
          {/* What the buttons below can do about it, when there is something to do. */}
          {(stuck.resend || stuck.cancel) && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
            {t(stuck.resend && stuck.cancel ? 'stuck_explain_both' : stuck.resend ? 'stuck_explain_resend' : 'stuck_explain_cancel')}
          </Typography>}
        </Box>
      </Stack>

      {/* What sending it cost: only for payments this wallet paid for. */}
      {fee !== null && <Stack direction="row" justifyContent="space-between" alignItems="baseline" gap={2} sx={{ px: 2, py: 1.5, borderRadius: 3, bgcolor: theme => theme.tokens.fillTertiary }}>
        <Typography variant="body2" color="text.secondary">{t('actcon_fee_label')}</Typography>
        <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>{masked ? <Box component="span" role="img" aria-label={t('home_balance_hidden')}>•••</Box> : <AmountDisplay>{fee}</AmountDisplay>}</Typography>
      </Stack>}

      {appDomain && <ButtonBase onClick={() => { onClose(); history.push(`/dashboard/app/${encodeURIComponent(app?.domain || appDomain)}`) }} aria-label={t('activity_v2_open_app', { name: appName })}
        sx={{ width: '100%', justifyContent: 'flex-start', gap: 1.5, px: 2, py: 1.25, borderRadius: 3, textAlign: 'left', bgcolor: theme => theme.tokens.fillTertiary, transition: 'background-color 120ms',
          '&:hover': { bgcolor: theme => theme.tokens.fillSecondary }, '&.Mui-focusVisible': { outline: '2px solid', outlineColor: theme => theme.tokens.focusRing, outlineOffset: 2 } }}>
        <AppTile name={appName} icon={app?.iconImageUrl} domain={appDomain} size={36} />
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography variant="caption" color="text.secondary" component="span" sx={{ display: 'block' }}>{t('activity_v2_app')}</Typography>
          <Typography variant="body2" component="span" noWrap sx={{ display: 'block', fontWeight: 600 }}>{appName}</Typography>
        </Box>
        <ChevronForwardIcon aria-hidden="true" sx={{ fontSize: 18, color: 'text.secondary', flexShrink: 0, '[dir="rtl"] &': { transform: 'scaleX(-1)' } }} />
      </ButtonBase>}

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

/**
 * What the sheet reads about this one transaction when it opens, in one listActions call: the fee
 * of a payment this wallet sent (null until known, or when there is none), and the collectible it
 * moved when the list doesn't know yet (one an app made or delivered carries none of the
 * Collectibles page's labels). That call is made anyway for a payment sent; otherwise only where
 * nothing moved (how a collectible usually arrives) or the action has a collectible label, never
 * for an ordinary payment received. What it finds goes to the shared store, so the row shows it too.
 */
function useActionParts(action: WalletAction, time?: number): { fee: number | null; collectible: ActionCollectible | null | undefined } {
  const { managers, adminOriginator } = useContext(WalletContext)
  const wallet = managers.permissionsManager
  const scope = useCollectiblesScope()
  const collectible = useStoredCollectible(action.txid)
  const [fee, setFee] = useState<number | null>(null)
  useEffect(() => {
    if (!wallet || !action.txid) return
    const wantFee = action.isOutgoing && activityDirection(action) !== 'in'
    const wantCollectible = actionCollectibles.get(scope, action.txid) === undefined && (wantFee || action.satoshis === 0 || hasCollectibleLabel(action))
    if (!wantFee && !wantCollectible) return
    let alive = true
    readActionWithParts(wallet, adminOriginator, action, time, wantCollectible).then(row => {
      if (!row) return
      if (wantCollectible) actionCollectibles.set(scope, action.txid, collectibleOfAction(row))
      if (alive && wantFee) setFee(feeOf(row))
    }).catch(() => { /* no fee or picture shown */ })
    return () => { alive = false }
  }, [wallet, adminOriginator, action.txid, scope]) // eslint-disable-line react-hooks/exhaustive-deps
  return { fee, collectible }
}

/**
 * The collectible this action moved, larger: its picture as the Collectibles page shows it (a text
 * inscription as its text, never as a page), with the action's corner badge, its name and
 * collection under it and, while it is still in this wallet, a link that opens it in Collectibles.
 * The picture needs no text of its own: the name is right under it.
 */
function CollectibleHero({ action, collectible, chain, onClose }: { action: WalletAction; collectible: ActionCollectible; chain: Chain; onClose: () => void }) {
  const { t } = useTranslation()
  const size = 120
  const href = collectible.owned && collectible.collectionId ? `/dashboard/collectibles/${collectible.collectionId}?item=${encodeURIComponent(collectible.outpoint)}` : ''
  return <Stack alignItems="center" gap={1}>
    <Box sx={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      <CollectibleImage item={collectible} chain={chain} radius={Math.round(size * 0.14)} eager />
      <FaceBadge action={action} size={faceBadgeSize(size)} />
    </Box>
    <Box sx={{ maxWidth: '32ch', mt: 0.5 }}>
      <Typography variant="subtitle1" component="p" dir="auto" sx={{ fontWeight: 600, overflowWrap: 'anywhere', textWrap: 'balance' }}>{collectible.name || t('activity_collectible')}</Typography>
      {collectible.collectionName && <Typography variant="body2" color="text.secondary" dir="auto" sx={{ overflowWrap: 'anywhere' }}>{collectible.collectionName}</Typography>}
    </Box>
    {href && <Button component={RouterLink} to={href} onClick={onClose} size="small" color="inherit"
      endIcon={<ChevronForwardIcon aria-hidden="true" sx={{ '[dir="rtl"] &': { transform: 'scaleX(-1)' } }} />}
      sx={{ borderRadius: 999, px: 1.5, color: 'text.secondary', bgcolor: theme => theme.tokens.fillTertiary, '&:hover': { bgcolor: theme => theme.tokens.fillSecondary, color: 'text.primary' },
        '&.Mui-focusVisible': { outline: '2px solid', outlineColor: theme => theme.tokens.focusRing, outlineOffset: 2 } }}>
      {t('activity_collectible_view')}
    </Button>}
  </Stack>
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
function DetailsActions({ action, explorer, chain, onClose, time }: { action: WalletAction; explorer: boolean; chain: Chain; onClose: () => void; time?: number }) {
  const { t } = useTranslation()
  const pending = activityState(action.status) === 'pending'
  const history = useHistory()
  const who = useActionWho()(action)
  const [finding, setFinding] = useState(false)
  const stuck = useStuckPayment(action, chain, time, onClose)
  // Equal widths across the row: Add to contacts first (the one solid button, when there is someone
  // to save), then the transaction's own actions. No Close: × and Esc close the sheet.
  const button = { flex: '1 1 0', minWidth: 140 } as const
  const addContact = () => { setFinding(true); void saveContactFrom(action, who, chain, path => { onClose(); history.push(path) }).then(found => { if (!found) toast.error(t('activity_quick_payer_unknown')) }).finally(() => setFinding(false)) }
  return <Stack direction="row" gap={1} flexWrap="wrap" sx={{ width: '100%' }}>
    {canSaveContact(who) && <Button size="large" variant="contained" startIcon={<PersonAddOutlineIcon />} disabled={finding} onClick={addContact} sx={button}>{t('contacts_save_to')}</Button>}
    {action.txid && explorer && <Button size="large" variant="outlined" startIcon={<OpenOutlineIcon />} href={`${wocExplorerBase(chain)}/tx/${action.txid}`} target="_blank" rel="noopener noreferrer" sx={button}>{t('activity_v2_whatsonchain')}</Button>}
    {pending && <Button size="large" variant="outlined" startIcon={<RefreshIcon />} onClick={() => window.dispatchEvent(new CustomEvent(WALLET_REFRESH_EVENT))} sx={button}>{t('activity_v2_check_again')}</Button>}
    {stuck.offer.resend && <Button size="large" variant="outlined" startIcon={<SyncOutlineIcon />} disabled={stuck.busy !== null} aria-busy={stuck.busy === 'resend'} onClick={() => void stuck.resend()} sx={button}>
      {stuck.busy === 'resend' ? t('stuck_resending') : t('stuck_resend')}
    </Button>}
    {stuck.offer.cancel && <Button size="large" variant="outlined" color="error" disabled={stuck.busy !== null} onClick={stuck.askCancel} sx={button}>
      {stuck.busy === 'cancel' ? t('stuck_cancelling') : t('stuck_cancel')}
    </Button>}
    {stuck.offer.cancel && <CustomDialog open={stuck.confirming} onClose={() => { if (stuck.busy === null) stuck.keep() }} maxWidth="xs"
      title={t('stuck_cancel_title')} description={t('stuck_cancel_body')}
      actions={<>
        <Button onClick={stuck.keep} disabled={stuck.busy !== null}>{t('stuck_cancel_keep')}</Button>
        <Button variant="contained" color="error" disabled={stuck.busy !== null} aria-busy={stuck.busy === 'cancel'} onClick={() => void stuck.cancel()}>
          {stuck.busy === 'cancel' ? t('stuck_cancelling') : t('stuck_cancel')}
        </Button>
      </>}>{null}</CustomDialog>}
  </Stack>
}

/**
 * Which of Send again and Cancel payment this action gets (activity/stuckPayment.ts). Send again
 * needs this computer's own wallet storage: the main process posts from it; a wallet kept on a
 * storage server is sent by that server.
 */
function useStuckOffer(action: WalletAction, time?: number): StuckPaymentActions {
  const { useRemoteStorage } = useContext(WalletContext)
  const offer = stuckPaymentActions({ status: action.status, isOutgoing: action.isOutgoing, txid: action.txid, time })
  const local = !useRemoteStorage && typeof window !== 'undefined' && typeof window.electronAPI?.storage?.callMethod === 'function'
  return { resend: offer.resend && local, cancel: offer.cancel }
}

/**
 * Send again and Cancel payment, one at a time (a ref guards against a second click before the
 * busy state renders). Each holds off a network switch while it runs, says how it went in a toast
 * and asks the lists to refresh; a cancelled payment's sheet closes.
 */
function useStuckPayment(action: WalletAction, chain: Chain, time: number | undefined, onClose: () => void) {
  const { t } = useTranslation()
  const { managers, adminOriginator } = useContext(WalletContext)
  const wallet = managers.permissionsManager
  const offer = useStuckOffer(action, time)
  const [busy, setBusy] = useState<null | 'resend' | 'cancel'>(null)
  const [confirming, setConfirming] = useState(false)
  const running = useRef(false)
  const alive = useRef(true)
  useEffect(() => () => { alive.current = false }, [])

  const run = useCallback(async (kind: 'resend' | 'cancel', work: () => Promise<void>) => {
    if (running.current) return
    running.current = true
    setBusy(kind)
    let release: (() => void) | undefined
    try {
      release = beginUserWalletOperation()
      await work()
    } catch (error) {
      toast.error(plainWalletError(error instanceof Error ? error.message : String(error ?? '')))
    } finally {
      release?.()
      running.current = false
      if (alive.current) setBusy(null)
    }
  }, [])

  const resend = useCallback(() => run('resend', async () => {
    if (!wallet || !action.txid) throw new Error('Wallet not available')
    const { publicKey: identityKey } = await wallet.getPublicKey({ identityKey: true }, adminOriginator)
    const reply = await window.electronAPI.storage.callMethod(identityKey, chain, 'rebroadcastAction', [action.txid])
    if (!reply?.success) throw new Error(storageFailureText(reply))
    const outcome = reply.result?.outcome
    if (outcome === 'sent') toast.success(t(resendOutcomeKey(outcome)))
    else toast.error(t(resendOutcomeKey(outcome)))
    window.dispatchEvent(new CustomEvent(WALLET_REFRESH_EVENT))
  }), [run, wallet, adminOriginator, chain, action.txid, t])

  const cancel = useCallback(() => run('cancel', async () => {
    if (!wallet || !action.txid) throw new Error('Wallet not available')
    let result: unknown
    try { result = await wallet.abortAction({ reference: action.txid }, adminOriginator) }
    catch (error) {
      // abortAction refuses a payment that has reached the network since the sheet opened.
      const message = error instanceof Error ? error.message : String(error ?? '')
      if (/has not been signed and shared to the network/i.test(message)) {
        setConfirming(false)
        toast.error(t('stuck_cancel_too_late'))
        window.dispatchEvent(new CustomEvent(WALLET_REFRESH_EVENT))
        return
      }
      throw error
    }
    const outcome = cancelOutcome(result)
    setConfirming(false)
    if (outcome === 'too-late') toast.error(t('stuck_cancel_too_late'))
    else toast.success(t(outcome === 'pending' ? 'stuck_cancel_pending' : 'stuck_cancelled'))
    window.dispatchEvent(new CustomEvent(WALLET_REFRESH_EVENT))
    if (outcome !== 'too-late') onClose()
  }), [run, wallet, adminOriginator, action.txid, onClose, t])

  return {
    offer,
    busy,
    confirming,
    resend,
    cancel,
    askCancel: () => { if (!running.current) setConfirming(true) },
    keep: () => setConfirming(false),
  }
}

/** A failed storage call's message, with the toolbox error's code (WERR_…) when it sent one, for plainWalletError. */
function storageFailureText(reply: { error?: string; walletError?: string } | undefined): string {
  const message = reply?.error || 'Unable to broadcast transaction'
  try {
    const name = reply?.walletError ? JSON.parse(reply.walletError)?.name : undefined
    return typeof name === 'string' && name.startsWith('WERR_') && !message.includes(name) ? `${name}: ${message}` : message
  } catch { return message }
}

/** Copies a transaction ID and says so in a toast (the toast is announced to screen readers). */
async function copyTxid(txid: string, t: (key: string) => string) {
  try { await navigator.clipboard.writeText(txid); toast.success(t('activity_v2_txid_copied')) }
  catch { toast.error(t('copy_failed')) }
}
