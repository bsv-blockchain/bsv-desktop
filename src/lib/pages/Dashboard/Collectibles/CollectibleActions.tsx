import { identonym, personLabel } from '../../../components/sigil/identityDisplay'
import IdentifierRow from '../../../components/sigil/IdentifierRow'
/**
 * Send and Burn, each confirmed before anything is spent.
 *
 * Send is a bottom sheet in two steps: who (a contact, an identity key or a BSV address), then a
 * review (what, to whom, how it gets there, the network fee) with Send on its own button. Once sent,
 * the same sheet shows it leaving (the item, then who has it now) until Done. Burn is
 * a centred dialog, as every destructive decision here is: what it means, then type the name or
 * "burn" (or that word in the page's language) to unlock the button.
 *
 * Both open over the item sheet, so the field is focused once the opening animation has finished
 * (autoFocus fires while the sheet underneath still holds focus, and loses).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Autocomplete, Box, Button, Dialog, DialogActions, DialogContent, Stack, TextField, Typography } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { useTranslation } from 'react-i18next'
import type { WalletInterface } from '@bsv/sdk'
import BottomSheet from '../../../components/BottomSheet'
import { CheckmarkIcon, CloseCircleIcon, FlameOutlineIcon, InformationCircleOutlineIcon } from '../../../components/icons'
import SigilFace from '../../../components/sigil/SigilFace'
import { plainWalletError } from '../../../utils/walletErrors'
import { toast } from '../../../utils/toast'
import { beginUserWalletOperation } from '../../../services/httpBridgeSession'
import type { Chain } from '../../../utils/woc'
import { useContacts } from '../Contacts/useContacts'
import { contactLabel, shortRecipient, type Contact } from '../Contacts/contactsModel'
import { parsePaymentTarget } from '../Payments/paymentProtocol'
import { loadFeeRate } from '../Payments/payMax'
import CollectibleImage from './CollectibleImage'
import { burnConfirmed, displayName, estimateMoveFee, type Collectible } from './collectiblesModel'
import { burnCollectible, deliverCollectible, sendToAddress, sendToIdentity, type Inbox, type PendingDelivery } from './collectiblesWallet'
import { burnScript } from './ordinals'

type Target = { kind: 'identity' | 'address'; recipient: string; name: string }

/** The fee as the page shows it before sending: "about N sats". */
function useFeeEstimate(chain: Chain, remote: boolean, outputBytes: number, active: boolean): number | null {
  const [rate, setRate] = useState<number | null>(null)
  useEffect(() => {
    if (!active) return
    let alive = true
    void loadFeeRate(chain, remote, (window as any).electronAPI?.fees).then(value => { if (alive) setRate(value.rate) })
    return () => { alive = false }
  }, [chain, remote, active])
  return rate === null ? null : estimateMoveFee(outputBytes, rate)
}

function Thing({ item, chain }: { item: Collectible; chain: Chain }) {
  const { i18n } = useTranslation()
  const align = i18n.dir?.(i18n.language) === 'rtl' ? 'right' : 'left'
  return <Stack direction="row" alignItems="center" gap={1.5} sx={{ p: 1.5, borderRadius: 3, bgcolor: theme => theme.tokens.fillTertiary }}>
    <Box sx={{ width: 56, flexShrink: 0 }}><CollectibleImage item={item} chain={chain} eager radius={10} /></Box>
    <Box sx={{ minWidth: 0 }}>
      <Typography variant="subtitle2" dir="auto" sx={{ overflowWrap: 'anywhere', textAlign: align }}>{displayName(item)}</Typography>
      <Typography variant="caption" color="text.secondary" noWrap component="p"><bdi>{item.collectionName}</bdi>{item.number !== undefined && <> · #{item.number.toLocaleString(i18n.language)}</>}</Typography>
    </Box>
  </Stack>
}

/**
 * Sent: the item rises out of its place, tilts and catches the light, and travels along a dotted
 * path to the face of who has it now, where a check lands. With reduced motion it is simply shown
 * arrived. The words below say where it will show up (or that their wallet still has to be told).
 */
function SentScene({ item, chain, target, undelivered }: { item: Collectible; chain: Chain; target: Target; undelivered: boolean }) {
  const { t } = useTranslation()
  const ease = 'cubic-bezier(.2,.8,.2,1)'
  return <Stack alignItems="center" gap={2} role="status" sx={{ pt: 1, pb: 0.5, textAlign: 'center',
    '@keyframes sentRise': { '0%': { opacity: 0, transform: 'translateY(28px) scale(.82) rotate(-7deg)' }, '55%': { opacity: 1, transform: 'translateY(-8px) scale(1.04) rotate(2deg)' }, '100%': { opacity: 1, transform: 'translateY(0) scale(1) rotate(-3deg)' } },
    '@keyframes sentFloat': { '0%,100%': { transform: 'translateY(0) rotate(-3deg)' }, '50%': { transform: 'translateY(-6px) rotate(-1.5deg)' } },
    '@keyframes sentShine': { '0%': { transform: 'translateX(-160%) skewX(-18deg)' }, '100%': { transform: 'translateX(260%) skewX(-18deg)' } },
    '@keyframes sentGlow': { '0%': { opacity: 0, transform: 'scale(.6)' }, '45%': { opacity: 0.9 }, '100%': { opacity: 0.45, transform: 'scale(1)' } },
    '@keyframes sentDot': { '0%': { opacity: 0, transform: 'scale(.4)' }, '40%': { opacity: 1, transform: 'scale(1)' }, '100%': { opacity: 0.35, transform: 'scale(1)' } },
    '@keyframes sentFace': { '0%': { opacity: 0, transform: 'scale(.6)' }, '70%': { opacity: 1, transform: 'scale(1.08)' }, '100%': { opacity: 1, transform: 'scale(1)' } },
    '@keyframes sentCheck': { '0%': { opacity: 0, transform: 'scale(0) rotate(-40deg)' }, '70%': { opacity: 1, transform: 'scale(1.2) rotate(6deg)' }, '100%': { opacity: 1, transform: 'scale(1) rotate(0)' } },
    '@keyframes sentWords': { from: { opacity: 0, transform: 'translateY(6px)' }, to: { opacity: 1, transform: 'none' } },
    '@media (prefers-reduced-motion: reduce)': { '& *': { animation: 'none !important', opacity: '1 !important' }, '& .sent-shine': { display: 'none' } } }}>
    <Stack direction="row" alignItems="center" justifyContent="center" gap={1.5} aria-hidden="true" sx={{ position: 'relative', height: 176, width: '100%' }}>
      <Box sx={{ position: 'relative', width: 132, flexShrink: 0 }}>
        <Box sx={{ position: 'absolute', inset: -22, borderRadius: '50%', opacity: 0, animation: `sentGlow 1.1s ${ease} .15s forwards`,
          background: theme => `radial-gradient(closest-side, ${alpha(theme.tokens.success, theme.palette.mode === 'dark' ? 0.34 : 0.22)}, transparent)` }} />
        <Box sx={{ position: 'relative', opacity: 0, animation: `sentRise .8s ${ease} forwards, sentFloat 4.5s ease-in-out .8s infinite` }}>
          <Box sx={{ position: 'relative', borderRadius: '14px', overflow: 'hidden', boxShadow: theme => `0 18px 40px ${alpha('#000', theme.palette.mode === 'dark' ? 0.55 : 0.22)}, 0 0 0 1px ${theme.tokens.hairline}` }}>
            <CollectibleImage item={item} chain={chain} eager radius={14} />
            <Box className="sent-shine" sx={{ position: 'absolute', top: 0, bottom: 0, left: 0, width: '45%', pointerEvents: 'none', animation: 'sentShine 1.1s ease-out .55s both',
              background: 'linear-gradient(90deg, transparent, rgba(255,255,255,.55), transparent)' }} />
          </Box>
        </Box>
      </Box>
      <Stack direction="row" gap={0.75} alignItems="center">
        {[0, 1, 2, 3].map(i => <Box key={i} sx={{ width: 5, height: 5, borderRadius: '50%', bgcolor: 'text.secondary', opacity: 0, animation: `sentDot .5s ease-out ${0.75 + i * 0.12}s forwards` }} />)}
      </Stack>
      <Box sx={{ position: 'relative', flexShrink: 0, opacity: 0, animation: `sentFace .5s ${ease} 1.25s forwards` }}>
        <SigilFace recipient={target.recipient} kind={target.kind} size={56} />
        <Box sx={{ position: 'absolute', right: -4, bottom: -4, width: 24, height: 24, borderRadius: '50%', display: 'grid', placeItems: 'center', opacity: 0, animation: `sentCheck .45s ${ease} 1.6s forwards`,
          color: '#fff', bgcolor: theme => theme.tokens.success, boxShadow: theme => `0 0 0 3px ${theme.palette.background.paper}` }}>
          <CheckmarkIcon sx={{ fontSize: 15 }} />
        </Box>
      </Box>
    </Stack>
    <Box sx={{ opacity: 0, animation: 'sentWords .4s ease-out 1.2s forwards', maxWidth: 400 }}>
      <Typography variant="subtitle1" dir="auto" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{displayName(item)}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, textWrap: 'balance' }}>{t(target.kind === 'identity' ? 'collect_sent_body_identity' : 'collect_sent_body_address')}</Typography>
    </Box>
    {undelivered && <Alert severity="warning" sx={{ textAlign: 'start', width: '100%' }}>{t('collect_sent_undelivered', { who: target.name })}</Alert>}
  </Stack>
}

export function SendCollectibleSheet({ item, chain, wallet, originator, inbox, remoteStorage, onClose, onSent, addPending }: {
  item: Collectible | null
  chain: Chain
  wallet: WalletInterface | undefined
  originator: string
  inbox: Inbox | null
  remoteStorage: boolean
  onClose: () => void
  onSent: (item: Collectible) => void
  addPending: (row: PendingDelivery) => void
}) {
  const { t } = useTranslation()
  const { contacts, identity: ownKey } = useContacts()
  const [step, setStep] = useState<'who' | 'review' | 'sent'>('who')
  // Sent on chain, but their wallet hasn't been told yet (it is kept and tried again)
  const [undelivered, setUndelivered] = useState(false)
  const [input, setInput] = useState('')
  const [target, setTarget] = useState<Target | null>(null)
  const [problem, setProblem] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const whoRef = useRef<HTMLInputElement>(null)
  const open = !!item
  useEffect(() => { if (open) { setStep('who'); setInput(''); setTarget(null); setProblem(''); setError(''); setBusy(false); setUndelivered(false) } }, [open, item?.outpoint])
  const fee = useFeeEstimate(chain, remoteStorage, item ? item.lockingScript.length / 2 : 0, open && step === 'review')
  const options = useMemo(() => contacts.filter(contact => contact.recipient.toLowerCase() !== ownKey.toLowerCase()), [contacts, ownKey])

  const choose = (text: string, contact?: Contact) => {
    setError('')
    let parsed
    // The parser's own messages are about payments (and not in every language): say it our way.
    try { parsed = parsePaymentTarget(text, chain) } catch { setProblem(t('collect_send_who_enter')); return }
    if (parsed.kind === 'identity' && parsed.recipient.toLowerCase() === ownKey.toLowerCase()) { setProblem(t('collect_send_self')); return }
    if (parsed.kind === 'identity' && !inbox) { setProblem(t('collect_send_needs_messagebox')); return }
    const saved = contact ?? options.find(row => row.recipient.toLowerCase() === parsed.recipient.toLowerCase())
    setProblem('')
    setTarget({ kind: parsed.kind, recipient: parsed.recipient, name: saved ? contactLabel(saved) : personLabel(parsed.recipient) })
    setStep('review')
  }

  const send = async () => {
    if (!item || !target || !wallet) return
    setBusy(true); setError('')
    let release: (() => void) | undefined
    try {
      release = beginUserWalletOperation()
      if (target.kind === 'address') {
        await sendToAddress({ wallet, originator, item, address: target.recipient })
      } else {
        const result = await sendToIdentity({ wallet, originator, item, recipient: target.recipient })
        // On chain now: keep the delivery (or, if the transaction couldn't be read back, what builds
        // it) until their message box has it. It holds the only key to the collectible.
        const row: PendingDelivery = result.delivery
          ? { recipient: target.recipient, delivery: result.delivery, txid: result.txid, createdAt: Date.now() }
          : { recipient: target.recipient, draft: result.draft, txid: result.txid, createdAt: Date.now() }
        let delivered = false
        if (result.delivery) { try { await deliverCollectible(inbox!, target.recipient, result.delivery); delivered = true } catch { /* kept below */ } }
        if (!delivered) { addPending(row); setUndelivered(true) }
      }
      // It stays in this sheet: the list moves on when the sheet closes.
      setStep('sent')
    } catch (e) {
      setError(plainWalletError((e as Error)?.message || '') || t('collect_send_failed'))
    } finally { release?.(); setBusy(false) }
  }

  const who = <Stack gap={2}>
    {item && <Thing item={item} chain={chain} />}
    <Autocomplete freeSolo options={options} inputValue={input} onInputChange={(_, value) => { setInput(value); setProblem('') }}
      getOptionLabel={option => typeof option === 'string' ? option : option.recipient}
      filterOptions={(list, state) => { const q = state.inputValue.trim().toLowerCase(); return q ? list.filter(c => (c.name + ' ' + identonym(c.recipient)).toLowerCase().includes(q) || c.recipient.toLowerCase().includes(q)) : list }}
      renderOption={(props, option) => <Box component="li" {...props} key={option.recipient}><Box sx={{ minWidth: 0 }}>
        <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>{contactLabel(option)}</Typography>
        <Typography variant="caption" color="text.secondary" noWrap component="p">{option.kind === 'identity' ? t('collect_kind_identity') : t('collect_kind_address')} · {shortRecipient(option.recipient)}</Typography>
      </Box></Box>}
      onChange={(_, value) => { if (value && typeof value !== 'string') choose(value.recipient, value) }}
      renderInput={params => <TextField {...params} inputRef={whoRef} label={t('collect_send_who_label')} helperText={problem || t('collect_send_who_help')} error={!!problem}
        inputProps={{ ...params.inputProps, spellCheck: false, autoCapitalize: 'off', autoCorrect: 'off' }}
        onKeyDown={event => { if (event.key === 'Enter' && !event.defaultPrevented && input.trim()) { event.preventDefault(); choose(input.trim()) } }} />} />
  </Stack>

  const review = item && target && <Stack gap={2}>
    <Thing item={item} chain={chain} />
    <Box component="dl" sx={{ m: 0, px: 0.5 }}>
      {[[t('collect_review_to'), <>
          <Stack direction="row" alignItems="center" gap={1.25} sx={{ minWidth: 0 }}>
            <SigilFace recipient={target.recipient} kind={target.kind} size={48} />
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Typography component="div" variant="subtitle2" noWrap><bdi>{target.name}</bdi></Typography>
              {target.kind === 'identity'
                ? <IdentifierRow value={target.recipient} showName={target.name !== identonym(target.recipient)} />
                : <Typography dir="ltr" variant="caption" sx={{ overflowWrap: 'anywhere', userSelect: 'all' }}>{target.recipient}</Typography>}
            </Box>
          </Stack>
        </>],
        [t('collect_review_how'), target.kind === 'identity' ? t('collect_review_how_identity') : t('collect_review_how_address')],
        [t('collect_review_fee'), fee === null ? '…' : t('collect_review_fee_value', { count: fee })]].map(([term, value], index) =>
        <Box key={index} sx={{ display: 'grid', gridTemplateColumns: '96px minmax(0, 1fr)', gap: 2, py: 1.25, alignItems: index === 0 ? 'start' : undefined, '& + &': { borderTop: theme => `1px solid ${theme.tokens.hairline}` } }}>
          <Typography component="dt" variant="body2" color="text.secondary">{term}</Typography>
          <Typography component="dd" variant="body2" sx={{ m: 0, minWidth: 0 }}>{value}</Typography>
        </Box>)}
    </Box>
    {target.kind === 'address' && <Alert severity="warning" icon={<InformationCircleOutlineIcon />}>{t('collect_review_address_warning')}</Alert>}
    <Typography variant="body2" color="text.secondary">{t('collect_review_final')}</Typography>
    {error && <Alert severity="error">{error}</Alert>}
  </Stack>

  // Closing after it was sent is when the page moves on (the next item opens, the list reloads).
  const finish = () => { if (step === 'sent' && item) onSent(item); else onClose() }
  const wide = { flex: 1, minHeight: 48, borderRadius: 999, fontWeight: 600, minWidth: 0 }

  return <BottomSheet open={open} onClose={finish} busy={busy} width="sm"
    title={step === 'who' ? t('collect_send_title') : step === 'sent' ? t('collect_sent_title', { who: target?.name ?? '' }) : t('collect_review_title')}
    onBack={step === 'review' && !busy ? () => { setStep('who'); setError('') } : undefined}
    DialogProps={{ TransitionProps: { onEntered: () => whoRef.current?.focus() } }}
    actions={step === 'who'
      ? <><Button onClick={onClose} sx={{ color: 'text.primary' }}>{t('msgbox_cancel')}</Button><Button variant="contained" disabled={!input.trim()} onClick={() => choose(input.trim())} sx={{ borderRadius: 999, px: 2.5 }}>{t('collect_continue')}</Button></>
      : step === 'sent'
        ? <Button variant="contained" onClick={finish} sx={wide}>{t('copy_done')}</Button>
        : <Button variant="contained" onClick={() => void send()} disabled={busy || !wallet} aria-busy={busy} sx={wide}><Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{busy ? t('collect_sending') : t('collect_send_to', { who: target?.name ?? '' })}</Box></Button>}>
    {step === 'who' ? who : step === 'sent' ? (item && target && <SentScene item={item} chain={chain} target={target} undelivered={undelivered} />) : review}
  </BottomSheet>
}

export function BurnCollectibleDialog({ item, chain, wallet, originator, remoteStorage, onClose, onBurned }: {
  item: Collectible | null
  chain: Chain
  wallet: WalletInterface | undefined
  originator: string
  remoteStorage: boolean
  onClose: () => void
  onBurned: (item: Collectible) => void
}) {
  const { t } = useTranslation()
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const typeRef = useRef<HTMLInputElement>(null)
  const open = !!item
  const word = t('collect_burn_word')
  useEffect(() => { if (open) { setTyped(''); setError(''); setBusy(false) } }, [open, item?.outpoint])
  const fee = useFeeEstimate(chain, remoteStorage, burnScript().length / 2, open)
  const can = !!item && burnConfirmed(typed, [item.name, displayName(item)], [word]) && !busy && !!wallet

  const burn = async () => {
    if (!can || !item || !wallet) return
    setBusy(true); setError('')
    let release: (() => void) | undefined
    try {
      release = beginUserWalletOperation()
      await burnCollectible({ wallet, originator, item })
      toast.success(t('collect_burned_toast', { name: item.name }))
      onBurned(item)
    } catch (e) {
      setError(plainWalletError((e as Error)?.message || '') || t('collect_burn_failed'))
    } finally { release?.(); setBusy(false) }
  }

  return <Dialog open={open} onClose={() => !busy && onClose()} fullWidth maxWidth="xs" aria-labelledby="burn-collectible-title" aria-describedby="burn-collectible-description"
    TransitionProps={{ onEntered: () => typeRef.current?.focus() }} PaperProps={{ sx: { borderRadius: 6, p: 1 } }}>
    {item && <DialogContent sx={{ pt: 3 }}>
      <Box sx={{ display: 'grid', placeItems: 'center', mb: 1.5 }} aria-hidden="true"><FlameOutlineIcon sx={{ fontSize: 32, color: theme => theme.tokens.error }} /></Box>
      <Typography id="burn-collectible-title" variant="h4" component="h2" sx={{ textAlign: 'center', mb: 2, textWrap: 'balance' }}>{t('collect_burn_title', { name: `\u2068${displayName(item)}\u2069` })}</Typography>
      <Stack id="burn-collectible-description" component="ul" gap={1.25} sx={{ listStyle: 'none', m: 0, p: 0, mb: 2.5 }}>
        {[t('collect_burn_gone'), t('collect_burn_no_undo'), fee === null ? t('collect_burn_fee_unknown') : t('collect_burn_fee', { count: fee })].map((text, index) =>
          <Stack component="li" key={index} direction="row" gap={1.5} alignItems="flex-start">
            <Box aria-hidden="true" sx={{ mt: '1px', display: 'flex', flexShrink: 0 }}>{index < 2 ? <CloseCircleIcon sx={{ fontSize: 18, color: theme => theme.tokens.error }} /> : <InformationCircleOutlineIcon sx={{ fontSize: 18, color: 'text.secondary' }} />}</Box>
            <Typography variant="body2">{text}</Typography>
          </Stack>)}
      </Stack>
      <TextField fullWidth size="small" label={t('collect_burn_type_word', { word })} value={typed} onChange={event => setTyped(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') void burn() }} disabled={busy} autoComplete="off" inputRef={typeRef} inputProps={{ spellCheck: false }} />
      {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
    </DialogContent>}
    <DialogActions sx={{ px: 3, pb: 2.5, gap: 1, '& > :not(style) ~ :not(style)': { ml: 0 } }}>
      <Button size="large" onClick={onClose} disabled={busy} sx={{ flex: 1, color: 'text.primary', bgcolor: theme => theme.tokens.fillSecondary, '&:hover': { bgcolor: theme => theme.tokens.fill } }}>{t('msgbox_cancel')}</Button>
      <Button size="large" color="error" variant="contained" onClick={() => void burn()} disabled={!can} aria-busy={busy} sx={{ flex: 1 }}>{busy ? t('collect_burning') : t('collect_burn_confirm')}</Button>
    </DialogActions>
  </Dialog>
}
