import { getWalletService } from '../../../hooks/useWalletService'
import { currentReview, requestReview } from '../../../services/reviewedDebit'
import { AddressPaymentUncertain, REVIEW_CANCELLED, sendToAddress, type FinalReview } from './paymentCost'
import LocalEpicInvoice from './LocalEpicInvoice'
import { COLOR_TTN_BRIDGE, colorTrial, isEpicColorBridgeEnabled, isTtnColorBridgeEnabled } from '../../../../../integrations/color-ttn/bridge'
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Autocomplete, Box, Button, Chip, CircularProgress, InputAdornment, Paper, Stack, Tab, Tabs, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material'

import { alpha } from '@mui/material/styles'
import { visuallyHidden } from '@mui/utils'
import { Link as RouterLink, useHistory, useLocation } from 'react-router-dom'
import { ActivityList } from '../Activity'
import { activityState } from '../activity/activityModel'
import { useHideBalance } from '../activity/useHideBalance'
import { useTranslation, Trans } from 'react-i18next'
import IdentifierTerm from '../../../components/identifier/IdentifierTerm'
import { P2PKH } from '@bsv/sdk'
import { IncomingPaymentRequest } from '@bsv/message-box-client'
import { useIdentitySearch } from '@bsv/identity-react'
import { QRCodeSVG } from 'qrcode.react'
import { WalletContext } from '../../../WalletContext'
import { EmptyState } from '../../../components/art/EmptyState'
import { InboxArt } from '../../../components/art/InboxArt'
import { RequestsArt } from '../../../components/art/RequestsArt'
import { beginUserWalletOperation } from '../../../services/httpBridgeSession'
import AmountInput from '../../../components/AmountInput'
import { announcePaymentRequests } from '../../../components/shell/paymentsWaiting'
import CopyButton from '../../../components/CopyButton'
import { SkeletonBlock, SkeletonList, SkeletonRegion } from '../../../components/Skeleton'
import CopyTextButton from '../CopyTextButton'
import LoadFailed from '../LoadFailed'
import { useWalletRefresh } from '../useWalletRefresh'
import { earlierOutgoing, noteFirstWalletPayment } from './firstPayment'
import { useWalletOverview } from '../../../hooks/useWalletOverview'
import AmountDisplay from '../../../components/AmountDisplay'
import { formatSatoshis } from '../../../components/AmountDisplay/amountFormatHelpers'
import AddressReceive from './AddressReceive'
import KeptDirectPayments from './KeptDirectPayments'
import QrScanner from './QrScanner'
import { writeNote, actionNotesKey } from '../activity/actionNotes'
import { cleanNote, identityKey, isFaceToFaceCode, networkLabel, parsePaymentTarget, PaymentTarget, peerPayLink, validAmount } from './paymentProtocol'
import { broadcastPayment } from './broadcast'
import { deliverMessageBoxPayment, OutgoingPayment, prepareRoutedPayment, redeliverReceipt, canShareReceipt, receiptHost, resolvePaymentHost, sendOnce } from './messageBoxPayments'
import ReceiptRecovery from './ReceiptRecovery'
import { deliverDirect } from './directPayments'
import { pendingReceipt } from './directReceipts'
import { deliveryProblem, liveStatus } from './delivery'
import { payIdentity, type FallbackReason } from './payFlow'
import { ESTIMATE_MARGIN_BYTES, findMaxByDryRun, loadFeeRate, loadSpendableCoins, maxSendable, payPreview, rateFromFee, txSize, type FeeRate, type MaxResult } from './payMax'
import { INSUFFICIENT_FUNDS, sendErrorMessage } from './payFlow'
import { identityName } from '../../../utils/identityNames'
import { toast } from '../../../utils/toast'
import { addToOutbox, markBroadcastSubmitted, markOutboxDelivered, outboxStorageKey, readOutbox, repeatCandidate, subscribeOutbox } from './outbox'
import { ArrowForwardIcon, ChevronDownIcon, ChevronForwardIcon, CopyOutlineIcon, QrCodeOutlineIcon, RefreshIcon } from '../../../components/icons'
import { ArrowUpRightIcon, ArrowDownLeftIcon } from '../../../components/icons/moneyArrows'
import { usePageCommands, type Command } from '../../../components/shell/commands'
import { useSubmitShortcut } from '../../../components/shell/useSubmitShortcut'
import SubmitHint, { submitKeyShortcuts } from '../SubmitHint'
import { readChoice, VIEW_KEYS, writeChoice } from '../viewState'
import { copyFromCommand } from '../copyCommand'
import { readClipboardOffer, readClipboardText } from './clipboardOffer'
import { group, GROUP_PX, groupRow, pillTabs, SectionHead, segmented, tabCount, tonal } from './groupStyles'
import SigilFace from '../../../components/sigil/SigilFace'
import RequestPermissionsSheet from './RequestPermissionsSheet'
import { useRequestPermissions } from './useRequestPermissions'
import { GetPaidTabArt, PayTabArt } from '../../../components/art/PayTabArt'
import { useContacts } from '../Contacts/useContacts'
import { checkContactKey } from '../Contacts/keyCheck'
import { toAddressLabel } from '../../../components/sigil/sigilModel'
import { contactLabel, findContact, sameRecipient, type KeyCheck } from '../Contacts/contactsModel'
import { forgetRecipient, forgottenStorageKey, readForgotten, readRecents, recentsStorageKey, rememberRecipient, subscribeRecents, updateRecents, withSavedPayments, type RecentRecipient } from './recentRecipients'
import { ShortcutKeys } from '../../../components/shell/Kbd'
import { ariaKeyShortcuts, isMacPlatform } from '../../../components/shell/shortcuts'
import { plainWalletError } from '../../../utils/walletErrors'
import { checkRecipient, knownRecipients, recipientRefs } from './recipientCheck'
import LookAlikeAlert from './LookAlikeAlert'
import { requestExpiry } from './requestExpiry'
import { afterChoosing, clampStep, landingFromParams, parsePayStep, paymentsSearch, previousStep, quickAmounts, stepNumber, whoLists, PAY_STEPS, type PayStep, type WhoRow } from './payStepsModel'
import StepHeader from './steps/StepHeader'
import PayWho from './steps/PayWho'
import PayAmount from './steps/PayAmount'
import PayReview from './steps/PayReview'
import { usePaymentAuth } from '../../../components/paymentAuth/usePaymentAuth'
import PaySent, { type SentPayment } from './steps/PaySent'
import GetPaidAmount from './steps/GetPaidAmount'

const invoicePasswordHint = 'Use the device password you set up in this wallet. Your computer login password is not required.'

const TtnTokenInvoice = colorTrial && import.meta.env.VITE_COLOR_TTN === '1' && import.meta.env.VITE_EPIC_TTN === '1'
  ? React.lazy(() => import('./TtnTokenInvoice'))
  : null
const TtnColorPanel = colorTrial && import.meta.env.VITE_COLOR_TTN === '1'
  ? React.lazy(() => import('../../../../../integrations/color-ttn/ColorPanel'))
  : null

/** Cards sit on the canvas without borders; rows inside them use a quiet fill instead of an outline. */
const card = { borderRadius: 4, p: 3, boxShadow: 'none', bgcolor: 'background.paper' }
const row = { bgcolor: (theme: any) => theme.tokens.fillTertiary, borderRadius: 2.5, p: 2 }
/** The amount is the one big thing on Send (Revolut): large, tabular figures. */
const bigAmount = { '& input': { fontVariantNumeric: 'tabular-nums', fontSize: 36, fontWeight: 600, letterSpacing: '-0.4px', py: 2, textAlign: 'center' }, '& .MuiInputAdornment-root .MuiTypography-root': { fontSize: 18, fontWeight: 500 } }
const short = (value: string) => `${value.slice(0, 12)}…${value.slice(-6)}`
const LIVE_DOT = { on: 'success.main', off: 'text.disabled', starting: 'text.secondary', error: 'error.main' } as const
/** `name`: who is being paid, as the page shows them (their name, or their short key). */
type Review = { target: PaymentTarget; amount: number; request?: IncomingPaymentRequest; name: string }
const IDENTITY_KEY = /^(02|03)[0-9a-f]{64}$/i
/** How long a message box check may take before it counts as unreachable. */
const REQUESTS_TIMEOUT_MS = 15_000
/** Rejects with `message` if `promise` hasn't settled within `ms`. */
const withTimeout = <T,>(promise: Promise<T>, ms: number, message: string) => new Promise<T>((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(message)), ms)
  promise.then(value => { clearTimeout(timer); resolve(value) }, error => { clearTimeout(timer); reject(error) })
})
/** Payment requests already announced in a toast this session, so opening Payments again doesn't repeat them. */
const announcedRequests = new Set<string>()

export default function Payments() {
  const { t, i18n } = useTranslation()
  const context = useContext(WalletContext)
  const { managers, chain, activeProfile, adminOriginator, peerPayClient, messageBoxUrl, useMessageBox, isHostAnointed, anointCurrentHost, anointmentLoading, switchingNetwork, directPay, openLiveReceiving, messageBoxReceived, retryMessageBoxPayment, settings, useRemoteStorage } = context
  const wallet = managers.permissionsManager
  const scope = useMemo(() => ({ wallet, chain, peerPayClient, profile: activeProfile?.identityKey }), [wallet, chain, peerPayClient, activeProfile?.identityKey])
  const scopeRef = useRef(scope)
  scopeRef.current = scope
  const location = useLocation(), history = useHistory()
  const requestedTab = new URLSearchParams(location.search).get('tab')
  // A link that names a tab opens it; otherwise the tab last used (kept across launches).
  const [rememberedTab, setRememberedTab] = useState(() => readChoice(VIEW_KEYS.paymentsTab, ['send', 'receive'] as const, 'send'))
  const tab = requestedTab === 'receive' || requestedTab === 'send' ? requestedTab : rememberedTab
  useEffect(() => { writeChoice(VIEW_KEYS.paymentsTab, tab) }, [tab])
  /** Pay's step (see payStepsModel.ts): kept in the URL as &step=…, shown only once what it needs exists. */
  const [payStep, setPayStep] = useState<PayStep>(() => parsePayStep(new URLSearchParams(location.search).get('step')) ?? 'who')
  const setTab = (value: string) => { const next = value === 'receive' ? 'receive' : 'send'; setRememberedTab(next); history.replace({ pathname: location.pathname, search: paymentsSearch(next, payStep) }) }
  const [identity, setIdentity] = useState(activeProfile?.identityKey || '')
  const [recipient, setRecipient] = useState('')
  const [recipientLabel, setRecipientLabel] = useState('')
  const [amount, setAmount] = useState<number | null>(null)
  const sendUnit = useState(false)
  const requestUnit = useState(false)
  const amountEdit = useRef(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [noticeSeverity, setNoticeSeverity] = useState<'success' | 'warning'>('success')
  const [busy, setBusy] = useState(false)
  const [repeatTx, setRepeatTx] = useState('')
  const [review, setReview] = useState<Review | null>(null)
  const visibleReview = useRef<Review | null>(null)
  useEffect(() => {
    visibleReview.current = review
    return () => {
      visibleReview.current = null
      const open = currentReview()
      if (open?.kind === 'payment' && open.manager === wallet) open.answer(false)
    }
  }, [review, wallet, tab])
  /** The live attempt could not reach the recipient: the review asks before using their message box. */
  const [fallback, setFallback] = useState<FallbackReason | null>(null)
  /** A live attempt is under way; Cancel aborts its dial. */
  const [reaching, setReaching] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const dialAbort = useRef<AbortController | null>(null)
  const [scan, setScan] = useState(false)
  /** A link or code carried its amount: the review opens as soon as it can. */
  const [wantReview, setWantReview] = useState(false)
  /** The payment just made, for the Sent step. */
  const [paid, setPaid] = useState<SentPayment | null>(null)
  /** The payer's own note (live payments carry it; see deliverDirect). */
  const [payNote, setPayNote] = useState('')
  const [noteOpen, setNoteOpen] = useState(false)
  /** Pay's Paste button: reading, and what it found when it wasn't payable. */
  const [pasting, setPasting] = useState(false)
  const [pasteProblem, setPasteProblem] = useState('')
  /** Get paid's step: an optional amount and note, then the code to share. */
  const [getPaidStep, setGetPaidStep] = useState<'amount' | 'share'>('amount')
  const headings = { who: useRef<HTMLHeadingElement>(null), amount: useRef<HTMLHeadingElement>(null), review: useRef<HTMLHeadingElement>(null), sent: useRef<HTMLHeadingElement>(null) }
  const getPaidHeadings = { amount: useRef<HTMLHeadingElement>(null), share: useRef<HTMLHeadingElement>(null) }
  /** Said politely when the step changes ("Step 2 of 4: How much"). */
  const [stepNews, setStepNews] = useState('')
  /** A payable value found on the clipboard, offered under the recipient field (never filled in by itself). */
  const [clipOffer, setClipOffer] = useState<string | null>(null)
  const recipientInput = useRef<HTMLInputElement | null>(null)
  const amountInput = useRef<HTMLInputElement | null>(null)
  const savedCard = useRef<HTMLDivElement>(null)
  const arrivedCard = useRef<HTMLDivElement>(null)
  /** Which inbox tab shows: payment requests, or payments that arrived while away. */
  const [inboxTab, setInboxTab] = useState<'requests' | 'arrived'>('requests')
  const sendPanel = useRef<HTMLDivElement | null>(null)
  const [receiveKind, setReceiveKind] = useState('wallet')
  const [requestAmount, setRequestAmount] = useState<number | null>(null)
  const [requestRecipient, setRequestRecipient] = useState('')
  const [requestDescription, setRequestDescription] = useState('')
  /** What the Get paid link is for: carried in the link and shown to the payer ("For: …"). */
  const [linkNote, setLinkNote] = useState('')
  /** The request whose Decline is open (an optional note goes with it), and that note. */
  const [declining, setDeclining] = useState('')
  const [declineNote, setDeclineNote] = useState('')
  const declineNoteInput = useRef<HTMLInputElement | null>(null)
  /** The clock for "Expires in …": requests say how long they have left, and update. */
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(timer) }, [])
  const [requests, setRequests] = useState<IncomingPaymentRequest[]>([])
  /** The first read of payment requests has finished (until then the list shows its skeleton). */
  const [requestsLoaded, setRequestsLoaded] = useState(false)
  // Tell the menu's Payments badge how many requests are waiting (it can't see this list itself).
  useEffect(() => { if (requestsLoaded) announcePaymentRequests({ count: requests.length, identity: identity || undefined, chain, items: requests.slice(0, 5).map(request => ({ sender: request.sender, amount: request.amount })) }) }, [requests, requestsLoaded, identity, chain])
  /** The notice is the first payment ever sent: it gets the celebration. */
  const [celebrate, setCelebrate] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [inboxError, setInboxError] = useState('')
  const [inboxBusy, setInboxBusy] = useState('')
  const [retrying, setRetrying] = useState('')
  const [identityLabel, setIdentityLabel] = useState('')
  const [outgoing, setOutgoing] = useState<OutgoingPayment[]>([])
  /** Saved payments are stored but cannot be read: nothing new can be saved (see outbox.ts). */
  const [outboxUnreadable, setOutboxUnreadable] = useState(false)
  const [permissionsOpen, setPermissionsOpen] = useState(false)
  /** Max and the network fee (see payMax.ts): the wallet's own answer to Max, with the balance it was for. */
  const [maxFound, setMaxFound] = useState<(MaxResult & { balance: number | null }) | null>(null)
  const [maxBusy, setMaxBusy] = useState(false)
  /** Max found nothing to send, or couldn't be worked out: said under the amount until it changes. */
  const [maxProblem, setMaxProblem] = useState('')
  /** A link asked for the most this wallet can send (?amount=max). */
  const [maxRequested, setMaxRequested] = useState(false)
  const [feeRate, setFeeRate] = useState<FeeRate | null>(null)
  /** The spendable coins payments are funded from, for the fee estimate. */
  const [coins, setCoins] = useState<number[] | null>(null)
  const refreshLock = useRef(false)
  /** Try again swaps the error for the list: focus stays on the requests card rather than falling to the page. */
  const requestsCard = useRef<HTMLDivElement>(null)
  const mutationLock = useRef(false)
  const outboxKey = identity ? outboxStorageKey(identity, chain) : null
  const messageBoxAvailable = !!peerPayClient && useMessageBox && !!messageBoxUrl
  /** Live sending needs a client with a signaler; without one, Pay goes straight to the message box. */
  const directSendable = !!directPay.client && directPay.via !== null
  /** A wallet identity can be paid live or through the message box; this says why neither works. */
  const identityIssue = !messageBoxAvailable && !directSendable ? deliveryProblem('messagebox', { messageBoxAvailable, directPay }) : ''
  const formatAmount = (sats: number) => formatSatoshis(sats, false, true, null, String(settings?.currency || '').toUpperCase())
  const live = liveStatus(directPay)
  /** The outcome of the user's own action: it replaces any earlier error. */
  // Confirmations are toasts (they come and go); `notice` is kept only for the first-payment celebration card.
  const notify = useCallback((message: string, options?: Parameters<typeof toast.success>[1]) => { setNotice(message); setNoticeSeverity('success'); setError(''); setCelebrate(false); toast.success(message, options) }, [])
  const closeScan = useCallback(() => setScan(false), [])
  /** Closing the review (Back, Cancel, Escape) drops what the attempt said, so it is not left on the page. */
  const closeReview = () => { setReview(null); setError(''); setNotice('') }
  // The balance and recent activity: Pay is held back when the amount alone is more than the balance, and only a wallet's first payment ever is celebrated.
  const overview = useWalletOverview()
  const identitySearch = useIdentitySearch({ wallet, originator: adminOriginator, onIdentitySelected: selected => { if (selected) { setRecipient(selected.identityKey); setRecipientLabel(selected.name || '') } } })

  // A dial still reaching someone is for the wallet and network that were open: abort it (nothing is made before it connects).
  useEffect(() => { dialAbort.current?.abort(); setReview(null); setPaid(null); setPayStep('who'); setWantReview(false); setPayNote(''); setRecipient(''); setRecipientLabel(''); setAmount(null); setError(''); setNotice(''); setClipOffer(null) }, [wallet, chain, activeProfile?.identityKey])
  useEffect(() => {
    sendUnit[1](false); requestUnit[1](false)
    setRequestAmount(null); setGetPaidStep('amount')
  }, [wallet, chain, activeProfile?.identityKey])
  // Max's answer and message belong to the wallet and network they were worked out for.
  useEffect(() => { setMaxFound(null); setMaxProblem('') }, [wallet, chain])
  // The address book: suggested in the recipient field, named in the form and the review.
  const { contacts, loaded: contactsLoaded, save: saveContact } = useContacts()
  // Who may send payment requests (allowed or blocked), shared with Contacts.
  const { rows: requestPermissions, set: setRequestPermission } = useRequestPermissions()
  const allowedCount = requestPermissions.filter(row => row.allowed).length
  /** What the key check found for the contact being paid (null while it looks, or for anyone else). */
  const [keyCheck, setKeyCheck] = useState<(KeyCheck & { recipient: string }) | null>(null)
  const [requestOpen, setRequestOpen] = useState(false)
  // From Contacts or an Activity row: ?to=<key or address>[&amount=<sats>] fills in Pay, ?from=<key> fills in a payment request. Nothing is sent.
  // Each lands on its step: ?to= on How much, ?to=&amount= on the review, ?scan=1 on Who with the scanner.
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const landing = landingFromParams(params)
    // A plain &step=… (Back, a link): that step, if what it needs exists (clampStep).
    if (!landing) { const asked = parsePayStep(params.get('step')); if (asked) setPayStep(asked); return }
    // ?scan=1 (Home's Scan tile): Pay with the code scanner open.
    if (landing.scan) { setRememberedTab('send'); setPaid(null); setPayStep('who'); setScan(true); history.replace({ pathname: location.pathname, search: paymentsSearch('send', 'who') }); return }
    let step: PayStep = 'who'
    if (landing.to) {
      identitySearch.handleInputChange(null, '', 'clear'); setReview(null); setPaid(null); setRecipient(landing.to); setRecipientLabel(''); setAmount(landing.amount ?? null); setError(''); setRememberedTab('send')
      // A link whose code carries its own amount goes to the review too.
      let carries = false
      try { carries = parsePaymentTarget(landing.to, chain).amount !== undefined } catch { /* the Who step says what is wrong */ }
      setWantReview(landing.step === 'review' || carries)
      step = 'amount'; setPayStep(step)
    }
    // ?amount=max ("Move my money" from a try-out wallet): the most this wallet can send, worked out as Max does.
    if (landing.max) setMaxRequested(true)
    if (landing.from) { setRequestRecipient(landing.from); setRequestOpen(true); setGetPaidStep('amount') }
    history.replace({ pathname: location.pathname, search: landing.to ? paymentsSearch('send', step) : paymentsSearch('receive') })
  }, [location.search]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => dialAbort.current?.abort(), [])
  // Live payments are answered only while the Receive tab is showing (see DirectPayManager).
  useEffect(() => (tab === 'receive' ? openLiveReceiving() : undefined), [tab, openLiveReceiving])
  // What a send said belongs to the Send tab: switching tabs (by the tabs, a command or a link) clears it.
  useEffect(() => { setError(''); setNotice('') }, [tab])
  // Arrivals are announced app-wide by PaymentToasts; message box payments are taken by MessageBoxAutoReceiver.
  useEffect(() => { setFallback(null); setCancelling(false); setRepeatTx('') }, [review])
  useEffect(() => { let alive = true; setIdentityLabel(''); if (identity) void identityName(wallet, adminOriginator, identity).then(name => { if (alive) setIdentityLabel(name) }); return () => { alive = false } }, [wallet, adminOriginator, identity])
  useEffect(() => { let alive = true; setIdentity(''); if (wallet) wallet.getPublicKey({ identityKey: true }, adminOriginator).then(result => { if (alive) setIdentity(result.publicKey) }).catch(error => { if (alive) setError(error.message || t('payy_identity_load_failed')) }); return () => { alive = false } }, [wallet, chain, adminOriginator])
  const readSaved = useCallback(() => { if (!outboxKey) return; const rows = readOutbox(outboxKey); setOutboxUnreadable(!rows); setOutgoing(rows ?? []) }, [outboxKey])
  useEffect(() => { setOutgoing([]); setOutboxUnreadable(false); readSaved() }, [readSaved])
  // Show writes made elsewhere in this window too, such as a delivery that outlived an earlier visit to this page.
  useEffect(() => { if (!outboxKey) return; return subscribeOutbox(key => { if (key === outboxKey) setOutgoing(readOutbox(key) ?? []) }) }, [outboxKey])
  /** Every outbox write is one of outbox.ts's, which start from the rows stored at that moment; the page then shows what was stored. */
  const writeOutbox = useCallback((write: (key: string) => OutgoingPayment[]) => { if (!outboxKey) throw new Error(t('payy_identity_loading')); setOutgoing(write(outboxKey)) }, [outboxKey, t])
  const addOutgoing = useCallback((row: OutgoingPayment) => writeOutbox(key => addToOutbox(key, row)), [writeOutbox])
  const markSubmitted = useCallback((txid: string) => writeOutbox(key => markBroadcastSubmitted(key, txid)), [writeOutbox])
  const markOutgoingDelivered = useCallback((txid: string) => writeOutbox(key => markOutboxDelivered(key, txid, 'direct')), [writeOutbox])
  // "Pay again": people paid from this device (stored here only; no lookups are made for them).
  const recentKeys = useMemo(() => identity ? { recents: recentsStorageKey(identity, chain), forgotten: forgottenStorageKey(identity, chain) } : null, [identity, chain])
  const [storedRecents, setStoredRecents] = useState<RecentRecipient[]>([])
  const [forgotten, setForgotten] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    if (!recentKeys) { setStoredRecents([]); setForgotten(new Set()); return }
    const read = () => { setStoredRecents(readRecents(recentKeys.recents)); setForgotten(readForgotten(recentKeys.forgotten)) }
    read()
    return subscribeRecents(key => { if (key === recentKeys.recents) read() })
  }, [recentKeys])
  const recents = useMemo(() => withSavedPayments(storedRecents, outgoing, identity, forgotten), [storedRecents, outgoing, identity, forgotten])
  /** A payment went out: its recipient moves to the front of Pay again. */
  const rememberPaid = (paid: Review) => {
    if (!recentKeys) return
    const name = paid.target.kind === 'identity' && paid.name !== short(paid.target.recipient) ? paid.name : ''
    updateRecents(recentKeys, (list, gone) => { gone.delete(paid.target.recipient.toLowerCase()); return rememberRecipient(list, { recipient: paid.target.recipient, kind: paid.target.kind, name, lastAmount: paid.amount, lastPaidAt: Date.now() }) })
  }
  const forgetRecent = (row: RecentRecipient) => { if (recentKeys) updateRecents(recentKeys, (list, gone) => { gone.add(row.recipient.toLowerCase()); return forgetRecipient(list, row.recipient) }) }
  const target = useMemo(() => { try { return parsePaymentTarget(recipient, chain) } catch { return null } }, [recipient, chain])
  // A saved contact is shown by the name it was saved under.
  const targetContact = findContact(contacts, target?.recipient)
  useEffect(() => { if (targetContact?.name && !recipientLabel && !isFaceToFaceCode(recipient)) setRecipientLabel(targetContact.name) }, [targetContact?.name, recipient]) // eslint-disable-line react-hooks/exhaustive-deps
  const targetError = useMemo(() => { if (!recipient.trim()) return ''; try { parsePaymentTarget(recipient, chain); return '' } catch (error) { return (error as Error).message } }, [recipient, chain])
  const looksLikeCode = /^[a-z][a-z0-9+.-]*:/i.test(recipient) || /^(0[23][a-f0-9]{10,}|[1mn][1-9A-HJ-NP-Za-km-z]{24,})$/i.test(recipient)
  const changeRecipient = (_event: React.SyntheticEvent, value: string, reason: string) => {
    if (reason === 'clear') { setRecipient(''); setRecipientLabel(''); setWantReview(false); identitySearch.handleInputChange(null, '', 'clear'); return }
    if (reason !== 'input') return
    if (isFaceToFaceCode(value)) { identitySearch.handleInputChange(null, '', 'clear'); adoptCode(value); return }
    setRecipient(value); setRecipientLabel(''); setError(''); setPasteProblem(''); setWantReview(false)
    let direct = false
    try { parsePaymentTarget(value, chain); direct = true } catch { direct = /^[a-z][a-z0-9+.-]*:/i.test(value) || /^(0[23][a-f0-9]{10,}|[1mn][1-9A-HJ-NP-Za-km-z]{24,})$/i.test(value) }
    // A pasted identity key is still looked up, so its owner's name can be shown and chosen.
    const search = !direct || IDENTITY_KEY.test(value.trim())
    identitySearch.handleInputChange(null, search ? value : '', search ? 'input' : 'clear')
  }
  /**
   * Search results (people this wallet hasn't saved; saved ones are in the list under the field,
   * filtered by the same text), plus a pasted identity key nobody's certificates name, by its short key.
   */
  const recipientOptions = useMemo(() => {
    const key = recipient.trim().toLowerCase()
    const listed = recipientLabel || !key ? [] : identitySearch.identities.filter(option => !findContact(contacts, option.identityKey))
    if (recipientLabel || !IDENTITY_KEY.test(key) || listed.some(option => option.identityKey.toLowerCase() === key) || findContact(contacts, key)) return listed
    return [...listed, { name: '', avatarURL: '', abbreviatedKey: '', identityKey: key, badgeIconURL: '', badgeLabel: '', badgeClickURL: '' }]
  }, [identitySearch.identities, recipient, recipientLabel, contacts])
  /** Step 1's lists, filtered by what is typed (not by a chosen person's name). */
  const lists = useMemo(() => whoLists(contacts, recents, recipientLabel ? '' : recipient, { locale: i18n.language }), [contacts, recents, recipient, recipientLabel, i18n.language])
  const fixedAmount = target?.amount
  /** Paying this wallet's own identity, such as after scanning its own Receive code. */
  const ownIdentity = target?.kind === 'identity' && !!identity && target.recipient === identity
  const sendAmount = fixedAmount ?? amount
  // The fee rate and the coins, for the fee shown under the amount; the coins again whenever the balance changes.
  useEffect(() => { let alive = true; setFeeRate(null); void loadFeeRate(chain, !!useRemoteStorage, window.electronAPI?.fees).then(rate => { if (alive) setFeeRate(rate) }); return () => { alive = false } }, [chain, useRemoteStorage])
  useEffect(() => { let alive = true; if (!wallet) { setCoins(null); return } void loadSpendableCoins(wallet, adminOriginator).then(list => { if (alive) setCoins(list) }).catch(() => { if (alive) setCoins(null) }); return () => { alive = false } }, [wallet, adminOriginator, overview.balance])
  /** Max's answer holds only for the balance it was worked out for. */
  const max = maxFound && maxFound.balance === overview.balance ? maxFound : null
  /** A dry run shows the rate storage really uses; else the configured one (or the default for remote storage). */
  const rate = max && !feeRate?.exact && rateFromFee(max.fee, txSize(max.inputs, 1)) > 0 ? rateFromFee(max.fee, txSize(max.inputs, 1)) : feeRate?.rate ?? 0
  // The fee and the balance after it follow the amount once typing pauses.
  const [settledAmount, setSettledAmount] = useState<number | null>(sendAmount ?? null)
  useEffect(() => { const timer = setTimeout(() => setSettledAmount(sendAmount ?? null), 300); return () => clearTimeout(timer) }, [sendAmount])
  const preview = useMemo(() => feeRate ? payPreview({ amount: settledAmount, balance: overview.balance, coins, rate, max }) : null, [feeRate, settledAmount, overview.balance, coins, rate, max])
  /**
   * Max: the most this wallet can send, after the network fee. The wallet's own dry run when it can
   * (exact), else an estimate from the coins and the fee rate with a small margin (see payMax.ts).
   */
  const fillMax = async () => {
    if (!wallet || maxBusy || mutationLock.current || switchingNetwork) return
    const edit = amountEdit.current
    const balance = overview.balance
    setMaxBusy(true); setMaxProblem(''); setError('')
    const release = beginUserWalletOperation()
    try {
      const found = await findMaxByDryRun(wallet, adminOriginator, balance)
      if (scopeRef.current !== scope) return
      let result = found
      if (found) setMaxFound({ ...found, balance })
      else {
        const list = coins ?? await loadSpendableCoins(wallet, adminOriginator)
        const estimate = feeRate ?? await loadFeeRate(chain, !!useRemoteStorage, window.electronAPI?.fees)
        result = maxSendable(list.length ? list : balance ? [balance] : [], estimate.rate, ESTIMATE_MARGIN_BYTES)
      }
      if (scopeRef.current !== scope || amountEdit.current !== edit) return
      if (!result || result.amount <= 0) { setAmount(null); setMaxProblem(t('payx_nothing_to_send')); return }
      setAmount(result.amount)
      requestAnimationFrame(() => amountInput.current?.focus())
    } catch (problem) {
      console.error('[Payments] Max failed:', problem)
      if (scopeRef.current === scope && amountEdit.current === edit) setMaxProblem(t('payx_max_failed'))
    } finally { release(); setMaxBusy(false) }
  }
  useEffect(() => { if (maxRequested && wallet && overview.balance !== null && fixedAmount === undefined) { setMaxRequested(false); void fillMax() } }, [maxRequested, wallet, overview.balance, fixedAmount]) // eslint-disable-line react-hooks/exhaustive-deps
  /** Typing an amount: Max's message no longer applies. */
  const changeAmount = (value: number | null) => { amountEdit.current++; setAmount(value); setMaxProblem(''); setWantReview(false) }
  // Always a link, as BSV Wallet shows it: it names the message box only when there is one, so senders can always pay live.
  const receiveLink = useMemo(() => { try { return identity ? peerPayLink(identity, useMessageBox && messageBoxUrl ? messageBoxUrl : undefined, requestAmount ?? undefined, linkNote, chain) : '' } catch { return '' } }, [useMessageBox, identity, messageBoxUrl, requestAmount, linkNote, chain])
  /** A scanned or pasted code. A face-to-face code (kilobytes long) stays the recipient, for its amount, but the field shows its payee. */
  const adoptCode = useCallback((value: string) => { setError(''); setNotice(''); setRecipient(value); setRecipientLabel(''); try { const parsed = parsePaymentTarget(value, chain); if (parsed.amount !== undefined) setAmount(parsed.amount); if (isFaceToFaceCode(value)) { setRecipientLabel(short(parsed.recipient)); void identityName(wallet, adminOriginator, parsed.recipient).then(name => { if (name) setRecipientLabel(label => label === short(parsed.recipient) ? name : label) }) } } catch (error) { if (isFaceToFaceCode(value)) setRecipient(''); setError((error as Error).message) } }, [chain, wallet, adminOriginator])

  /** The latest `t`, so a language change doesn't make a new `refresh` (which would re-run the on-entry check). */
  const tRef = useRef(t)
  tRef.current = t
  /** Why the last check failed ('' when it worked), for the toast of a check the person asked for. */
  const lastInboxError = useRef('')
  /** Payment requests from the message box. Resolves to the requests, or null if it couldn't check. */
  const refresh = useCallback(async (): Promise<IncomingPaymentRequest[] | null> => {
    if (!peerPayClient || !messageBoxAvailable || switchingNetwork || refreshLock.current) return null
    refreshLock.current = true; setRefreshing(true)
    try {
      // Payment requests only: payments are taken app-wide (MessageBoxAutoReceiver). A message box
      // that never answers counts as unreachable after REQUESTS_TIMEOUT_MS, so nothing spins forever.
      const [result] = await Promise.allSettled([withTimeout(peerPayClient.listIncomingPaymentRequests(messageBoxUrl), REQUESTS_TIMEOUT_MS, tRef.current('payy_inbox_unreachable'))])
      if (scopeRef.current !== scope) return null
      if (result.status === 'fulfilled') setRequests(result.value)
      setRequestsLoaded(true)
      lastInboxError.current = result.status === 'rejected' ? result.reason?.message || tRef.current('payy_inbox_unreachable') : ''
      setInboxError(lastInboxError.current)
      return result.status === 'fulfilled' ? result.value : null
    } finally { refreshLock.current = false; setRefreshing(false) }
  }, [peerPayClient, messageBoxAvailable, messageBoxUrl, switchingNetwork, scope])
  const requestsFound = (count: number) => t(count === 1 ? 'payments_v2_checked_one' : 'payments_v2_checked_many', { count })
  // Opening Payments checks the message box quietly: a toast only when requests arrived that this
  // session hasn't told you about yet. A failed check is shown in the Requests tab.
  const checkOnEntry = async () => {
    const found = await refresh()
    const fresh = (found ?? []).filter(request => !announcedRequests.has(request.messageId))
    found?.forEach(request => announcedRequests.add(request.messageId))
    if (fresh.length > 0) toast.info(requestsFound(fresh.length), { autoClose: 4000 })
  }
  /** A check the person asked for (Refresh, the command palette): "Checking for payments…", then what it found or why it couldn't. */
  const checkNow = async () => {
    if (!peerPayClient || !messageBoxAvailable || switchingNetwork) return
    const id = toast.loading(t('payments_v2_checking'))
    const found = await refresh()
    found?.forEach(request => announcedRequests.add(request.messageId))
    if (found) toast.update(id, { type: 'success', autoClose: 3000, render: found.length === 0 ? t('payments_v2_checked_none') : requestsFound(found.length) })
    else if (lastInboxError.current) toast.update(id, { type: 'error', render: lastInboxError.current })
    else toast.dismiss(id)
  }
  // The refresh shortcut: payment requests from the message box, and saved payments from this device.
  useWalletRefresh(() => { readSaved(); return refresh() })
  // Runs again only when the wallet, message box or network changes (not when the language does).
  useEffect(() => { setRequests([]); setRequestsLoaded(false); setInboxError(''); void checkOnEntry(); const timer = setInterval(() => { if (!document.hidden) void refresh() }, 20_000); return () => clearInterval(timer) }, [refresh])

  const finishHandoff = async (payment: OutgoingPayment, host: string) => {
    if (payment.request) {
      await sendOnce(peerPayClient, {
        recipient: payment.recipient, messageBox: 'payment_request_responses',
        body: JSON.stringify({ requestId: payment.request.requestId, status: 'paid', amountPaid: payment.amount })
      }, host)
      await peerPayClient.acknowledgeMessage({ messageIds: [payment.request.messageId], host: messageBoxUrl })
    }
    writeOutbox(key => markOutboxDelivered(key, payment.txid, 'messagebox', host))
  }
  const deliver = async (original: OutgoingPayment) => {
    if (!wallet || !peerPayClient || !outboxKey) throw new Error(t('payy_connect_message_box'))
    const release = beginUserWalletOperation()
    try {
      // Older pending rows and direct retries may have no saved route.
      const host = await resolvePaymentHost(peerPayClient, original.recipient, original.host, chain)
      const saved = readOutbox(outboxKey)?.find(row => row.txid === original.txid)
      if (scopeRef.current !== scope || !saved || saved.delivered || saved.recipient !== original.recipient ||
          saved.amount !== original.amount || saved.host !== original.host) throw new Error(t('pay_inbox_invalid'))
      if (!saved.broadcastSubmitted) {
        await broadcastPayment(wallet, saved.txid, adminOriginator)
        writeOutbox(key => markBroadcastSubmitted(key, saved.txid, host))
        window.dispatchEvent(new CustomEvent('balance-changed'))
      }
      await deliverMessageBoxPayment(peerPayClient, { ...saved, host })
      await finishHandoff(saved, host)
    } finally { release() }
  }
  const shareReceipt = async (original: OutgoingPayment, link: string) => {
    if (!wallet || !peerPayClient || !outboxKey || mutationLock.current || switchingNetwork) throw new Error(t('pay_inbox_invalid'))
    const saved = readOutbox(outboxKey)?.filter(row => row.txid === original.txid)
    if (saved?.length !== 1 || saved[0].recipient !== original.recipient || saved[0].amount !== original.amount) throw new Error(t('pay_inbox_invalid'))
    mutationLock.current = true
    setBusy(true)
    let release: (() => void) | undefined
    try {
      release = beginUserWalletOperation()
      await redeliverReceipt(peerPayClient, saved[0], link, chain, wallet, adminOriginator, () => scopeRef.current === scope)
      if (!saved[0].delivered) await finishHandoff(saved[0], receiptHost(saved[0], link, chain))
    } finally { release?.(); mutationLock.current = false; setBusy(false) }
  }
  const payAuth = usePaymentAuth()
  /**
   * Pays the reviewed payment. A wallet identity is paid live first (when this wallet can dial)
   * and through the message box otherwise; when the live attempt could not reach them, nothing
   * was made and the review asks before `send(true)` uses their message box. Payment requests
   * are always paid through the message box, which answers them.
   */
  const send = async (viaMessageBox = false) => {
    if (!review || !wallet || mutationLock.current || switchingNetwork || repeat === false) return
    // Use the final debit for the authentication threshold, including storage.
    // A failed fallback keeps its prompt, so Send to message box can be tried again.
    mutationLock.current = true; setBusy(true); setError(''); setNotice(''); if (!viaMessageBox) setFallback(null)
    // Read before this payment can show up in the activity.
    const priorOutgoing = earlierOutgoing({ loaded: overview.balance !== null, actions: overview.actions, totalActions: overview.totalActions })
    let prepared = false
    /** The payment's transaction, once made: the sender's own note is kept on it in Activity. */
    let sentTxid: string | undefined
    let sent = t('payy_sent')
    let pendingTitle: SentPayment['pendingTitle']
    let release: (() => void) | undefined
    const dial = new AbortController()
    const finalReview: FinalReview = {
      current: () => {
        const current = getWalletService().getSnapshot()
        return visibleReview.current === review && scopeRef.current === scope && current.lifecycle === 'ready' && !current.switchingNetwork &&
          current.selectedNetwork === chain && current.activeProfile?.identityKey === scope.profile &&
          current.managers.permissionsManager === wallet
      },
      confirm: async cost => {
        const yes = await requestReview(wallet, { kind: 'payment', cost, recipient: review.target.recipient })
        return yes && finalReview.current() && await payAuth.confirm({ satoshis: cost.total })
      }
    }
    try {
      release = beginUserWalletOperation()
      if (review.target.kind === 'identity' && !review.request) {
        const current = outboxKey && readOutbox(outboxKey)
        if (!current) throw new Error(t('payy_outbox_unreadable'))
        const last = repeatCandidate(current, review.target.recipient, review.amount)
        if (last && last !== repeatTx) {
          setOutgoing(current)
          throw new Error(t('payy_check_again'))
        }
      }
      const verifiedTarget = parsePaymentTarget(review.target.recipient, chain)
      if (verifiedTarget.kind !== review.target.kind || !validAmount(review.amount)) throw new Error(t('payy_check_again'))
      if (review.target.kind === 'identity') {
        const target = review.target
        const messageBox = messageBoxAvailable ? async () => {
          if (review.request) {
            const fresh = (await peerPayClient!.listIncomingPaymentRequests(messageBoxUrl)).find(request => request.messageId === review.request!.messageId)
            if (!fresh || fresh.sender !== target.recipient || fresh.amount !== review.amount || fresh.requestId !== review.request.requestId || fresh.expiresAt <= Date.now()) throw new Error(t('payy_request_changed'))
            const saved = outboxKey && readOutbox(outboxKey)
            if (!saved) throw new Error(t('payy_outbox_unreadable'))
            if (saved.some(payment => payment.request?.requestId === fresh.requestId && payment.recipient === fresh.sender)) throw new Error(t('payy_already_prepared'))
          }
          // The saved row, not the returned one: deliver needs its `request` to answer the request.
          let payment: OutgoingPayment | undefined
          await prepareRoutedPayment(peerPayClient!, wallet, target.recipient, review.amount, adminOriginator, target.host, chain, original => {
            sentTxid = original.txid
            payment = { ...original, via: 'messagebox' as const, ...(review.request ? { request: { requestId: review.request.requestId, messageId: review.request.messageId } } : {}) }
            addOutgoing(payment)
            prepared = true
          }, () => scopeRef.current === scope, finalReview)
          await deliver(payment!)
        } : undefined
        const direct = !viaMessageBox && !review.request && directSendable ? async () => {
          dialAbort.current = dial; setReaching(true)
          try {
            const { ack } = await deliverDirect({ client: directPay.client!, wallet, review: finalReview, originator: adminOriginator, markSubmitted, recipient: target.recipient, amount: review.amount, host: target.host, note: cleanNote(payNote) || undefined, persist: row => { addOutgoing(row); sentTxid = row.txid; prepared = true; dialAbort.current = null; setReaching(false) }, markDelivered: markOutgoingDelivered, signal: dial.signal })
            return { ackStatus: ack.status }
          } finally { dialAbort.current = null; setReaching(false) }
        } : undefined
        const outcome = await payIdentity({ direct, messageBox, name: review.name })
        // Cancelled while reaching them: nothing was made, so there is nothing to say.
        if (dial.signal.aborted && !prepared && outcome.kind !== 'paid_live') { setReview(null); return }
        // One payment, one transaction: never offer the message box once this payment exists.
        if (outcome.kind === 'ask_fallback' && prepared) throw new Error(t('payy_not_delivered_directly'))
        if (outcome.kind === 'ask_fallback') { setFallback(outcome.reason); return }
        if (outcome.kind === 'failed') throw new Error(outcome.message)
        pendingTitle = pendingReceipt(outcome)
        sent = outcome.kind === 'paid_messagebox'
          ? t('payy_sent_message_box')
          : pendingTitle ? t('pay_credit_wait') : t('payy_paid_live', { name: review.name, amount: formatAmount(review.amount) })
      } else {
        sentTxid = await sendToAddress(wallet, adminOriginator, new P2PKH().lock(review.target.recipient).toHex(),
          review.amount, toAddressLabel(review.target.recipient), finalReview)
      }
      rememberPaid(review)
      // The note goes on this payment in your own Activity too (it reaches them with a live payment).
      const ownNote = cleanNote(payNote)
      if (ownNote && sentTxid && identity) { try { writeNote(localStorage, actionNotesKey(identity, chain), sentTxid, ownNote) } catch { /* the note is optional */ } }
      // The Sent step says it; someone not saved yet is offered Save as contact, by the name they were paid by.
      const savedContact = findContact(contacts, review.target.recipient)
      const offerName = review.name !== short(review.target.recipient) && !savedContact ? review.name : ''
      setPaid({ pendingTitle, recipient: review.target.recipient, kind: review.target.kind, name: review.name, amount: review.amount, message: sent, ...(savedContact?.avatarURL ? { photo: savedContact.avatarURL } : {}), ...(savedContact ? {} : { saveAs: { name: offerName } }) })
      setReview(null); setRecipient(''); setRecipientLabel(''); setAmount(null); setMaxFound(null); setPayNote(''); setNoteOpen(false); setPayStep('sent'); setNotice(sent)
      setCelebrate(!pendingTitle && noteFirstWalletPayment({ identityKey: identity, earlierOutgoing: priorOutgoing })); window.dispatchEvent(new CustomEvent('balance-changed')); void refresh()
    } catch (error) {
      // Known causes in plain words (the library's detail goes to the console).
      const message = sendErrorMessage(error)
      if (message === REVIEW_CANCELLED) return
      if (error instanceof AddressPaymentUncertain) {
        setReview(null); setAmount(null); setPayStep('amount'); setError(message); void refresh()
        return
      }
      const shown = message === INSUFFICIENT_FUNDS ? t('pay_insufficient_funds') : plainWalletError(message, t)
      setError(prepared ? t('payy_saved_retry', { problem: shown }) : shown); if (prepared) setReview(null)
    } finally { release?.(); mutationLock.current = false; setBusy(false) }
  }
  const cancelReaching = () => { if (!dialAbort.current) return; setCancelling(true); dialAbort.current.abort() }
  const retryDirect = async (original: OutgoingPayment) => {
    if (!wallet || !outboxKey || mutationLock.current || switchingNetwork) return
    mutationLock.current = true; setBusy(true); setError(''); setNotice('')
    let release: (() => void) | undefined
    try {
      const pending = readOutbox(outboxKey)?.filter(row => row.txid === original.txid)
      if (pending?.length !== 1 || pending[0].delivered || pending[0].request || pending[0].recipient !== original.recipient ||
          pending[0].amount !== original.amount) throw new Error(t('pay_inbox_invalid'))
      const payment = pending[0]
      const problem = deliveryProblem('direct', { messageBoxAvailable, directPay })
      if (problem) throw new Error(problem)
      release = beginUserWalletOperation()
      const { ack } = await deliverDirect({ client: directPay.client!, wallet, originator: adminOriginator, markSubmitted, recipient: payment.recipient, amount: payment.amount, existing: payment, persist: () => {}, markDelivered: markOutgoingDelivered })
      if (ack.status === 'accepted') notify(t('payy_saved_delivered'))
      else toast.info(t('pay_credit_wait'))
      window.dispatchEvent(new CustomEvent('balance-changed'))
    } catch (error) { setError((error as Error).message || t('payy_still_pending')) } finally { release?.(); mutationLock.current = false; setBusy(false) }
  }
  const retryReceived = async (messageId: string) => {
    if (retrying || switchingNetwork) return
    setRetrying(messageId)
    try { await retryMessageBoxPayment(messageId) } finally { setRetrying('') }
  }
  /** Declines a payment request, with the optional note (the requester sees it with the answer). */
  const decline = async (request: IncomingPaymentRequest) => {
    setInboxBusy(request.messageId)
    let release: (() => void) | undefined
    try {
      release = beginUserWalletOperation()
      const note = declineNote.trim()
      await peerPayClient!.declinePaymentRequest({ request, ...(note ? { note } : {}) })
      setDeclining(''); setDeclineNote('')
      notify(t('payy_declined')); void refresh()
    } catch (error) { setError((error as Error).message) } finally { release?.(); setInboxBusy('') }
  }
  const openDecline = (messageId: string) => { setDeclining(messageId); setDeclineNote(''); requestAnimationFrame(() => declineNoteInput.current?.focus()) }
  const sendRequest = async () => {
    if (!peerPayClient || !validAmount(requestAmount) || busy) return
    setBusy(true); setError('')
    let release: (() => void) | undefined
    try {
      release = beginUserWalletOperation()
      const key = identityKey(requestRecipient)
      await peerPayClient.requestPayment({ recipient: key, amount: requestAmount, description: requestDescription.trim() || 'BSV payment request', expiresAt: Date.now() + 86400_000 })
      notify(t('payy_request_sent')); setRequestRecipient(''); setRequestDescription('')
    } catch (error) { setError((error as Error).message || t('payy_request_failed')) } finally { release?.(); setBusy(false) }
  }
  /** Review payment: opens the review only. Pay in the review stays a click. */
  const canReview = !!target && !ownIdentity && validAmount(sendAmount) && !busy && !switchingNetwork && !!identity && !(target.kind === 'identity' && !!identityIssue)
  const openReview = () => {
    if (!target || !canReview) return
    setWantReview(false); setNotice(''); setError(''); setReview({ target, amount: sendAmount!, name: recipientLabel || short(target.recipient) })
    if (!sameRecipient(keyCheckFor.current, target.recipient)) startKeyCheck(target.recipient)
  }
  /** A saved person: check, without holding anything up, that their certified name still leads to this key (see keyCheck.ts). */
  const keyCheckFor = useRef('')
  const startKeyCheck = (recipient: string) => {
    setKeyCheck(null); keyCheckFor.current = recipient
    const contact = findContact(contacts, recipient)
    if (contact && wallet) void checkContactKey(wallet, adminOriginator, contact).then(result => setKeyCheck({ ...result, recipient: contact.recipient }))
  }
  /** The key check found their certified name on another key: pay that one, and update the contact. */
  const payNewKey = (newKey: string) => {
    if (!keyCheck || keyCheck.result !== 'changed') return
    const saved = findContact(contacts, keyCheck.recipient)
    if (review) setReview({ ...review, target: { kind: 'identity', recipient: newKey } })
    setRecipient(newKey); setKeyCheck(null); keyCheckFor.current = newKey
    if (saved) void saveContact({ ...saved, recipient: newKey }, saved).then(() => toast.success(t('contacts_key_updated', { name: contactLabel(saved) }))).catch(problem => toast.error((problem as Error)?.message || t('contacts_save_failed')))
  }
  // Cmd/Ctrl+Enter from the Send form opens the review, while focus is in the form.
  useSubmitShortcut(() => { if (sendPanel.current?.contains(document.activeElement)) openReview() }, tab === 'send' && canReview && !review && !scan)
  // Once something is typed or chosen, the offer is gone for good (each value is offered once a session).
  useEffect(() => { if (recipient) setClipOffer(null) }, [recipient])
  const offerClipboard = () => { if (recipient) return; void readClipboardOffer(value => parsePaymentTarget(value, chain)).then(value => { if (value && !recipientInput.current?.value) setClipOffer(value) }) }
  const goSend = () => { setTab('send'); setError(''); if (paid) startOver(); requestAnimationFrame(() => (recipientInput.current ?? amountInput.current)?.focus()) }
  /** Someone chosen from a list on step 1 (or Pay again): straight on to How much. The review still comes before anything is paid. */
  const pickRow = (row: Pick<WhoRow, 'recipient' | 'kind' | 'name'>) => {
    setError(''); setNotice(''); setClipOffer(null); setPasteProblem(''); setWantReview(false); setPaid(null)
    identitySearch.handleInputChange(null, '', 'clear')
    setRecipient(row.recipient); setRecipientLabel(row.kind === 'identity' ? row.name || '' : '')
    startKeyCheck(row.recipient)
    setPayStep('amount')
  }
  /** Pay again (the palette's): fills in Send with them and moves to the amount. */
  const pickRecent = (row: RecentRecipient) => { setTab('send'); pickRow(row) }
  /** Brings a card on the right into view and moves focus to it (from the status line). */
  const showCard = (element: HTMLElement | null) => { element?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); element?.focus({ preventScroll: true }) }

  /* ---------------------------------- Pay, step by step ---------------------------------- */
  /**
   * The chosen recipient, for step 2's chip: a name over its short id; with no name, the short id over
   * what kind it is (never the id twice: a label picked from search can itself be the short id).
   */
  const recipientChip = (() => {
    if (!target) return { recipient: '', kind: 'identity' as const, name: '', detail: '' }
    const shortId = short(target.recipient)
    // This wallet itself (it can't be paid; step 1 says so): its own name, not its id.
    if (ownIdentity) return { recipient: target.recipient, kind: target.kind, name: activeProfile?.name || t('home_my_wallet'), detail: t('paystep_own_wallet_detail'), photo: undefined }
    const named = [recipientLabel, targetContact?.name].find(name => !!name && name !== shortId && name !== target.recipient)
    return { recipient: target.recipient, kind: target.kind, name: named || shortId, detail: named ? shortId : t(target.kind === 'identity' ? 'payy_to_identity' : 'payy_to_address'), photo: targetContact?.avatarURL }
  })()
  // This wallet itself can't be paid: whatever the link or address asked, it stays on step 1 with the warning.
  const step = clampStep(payStep, { target: !!target && !ownIdentity, review: !!review, sent: !!paid })
  const stepTitle = (value: PayStep) => value === 'who' ? t('paystep_who_title') : value === 'amount' ? t('paystep_amount_title') : value === 'review' ? t('payy_review_title') : paid?.pendingTitle ? t(paid.pendingTitle) : t('paystep_sent_title')
  /** Whether a value chosen on step 1 needs its warning read first: a look-alike of someone known, an address never paid before, or this wallet itself. */
  const needsWarning = (value: string) => {
    try {
      const parsed = parsePaymentTarget(value, chain)
      if (parsed.kind === 'identity' && !!identity && parsed.recipient === identity) return true
      const check = checkRecipient(recipientRefs(parsed), knownPayees)
      return !!check.lookalikeOf || (parsed.kind === 'address' && check.firstTime)
    } catch { return true }
  }
  /** After a scanned or pasted value: on to the amount, or to the review when it carries one; a warning keeps step 1 open. */
  const goOnFrom = (value: string) => {
    let hasAmount = false
    try { hasAmount = parsePaymentTarget(value, chain).amount !== undefined } catch { return }
    const next = afterChoosing({ hasAmount, warn: needsWarning(value) })
    if (next === 'who') { setPayStep('who'); setWantReview(false); return }
    setPayStep('amount'); setWantReview(next === 'review')
  }
  /** Continue on step 1, after reading what was typed or pasted and its warnings. */
  const continueWho = () => {
    if (!target || ownIdentity) return
    startKeyCheck(target.recipient)
    setPayStep('amount'); setWantReview(fixedAmount !== undefined)
  }
  /** A code read by the scanner. */
  const readCode = (value: string) => { if (review && !busy) closeReview(); setPasteProblem(''); setPaid(null); adoptCode(value); goOnFrom(value) }
  /** Paste: the clipboard, read because it was asked for, as the recipient. */
  const pasteRecipient = async () => {
    if (pasting) return
    setPasteProblem(''); setPasting(true)
    const value = await readClipboardText()
    setPasting(false)
    if (!value) { setPasteProblem(t('paystep_paste_empty')); return }
    try { parsePaymentTarget(value, chain) } catch { setPasteProblem(t('paystep_paste_not_payable')); return }
    if (review) closeReview()
    setClipOffer(null); setPaid(null); identitySearch.handleInputChange(null, '', 'clear'); adoptCode(value); goOnFrom(value)
  }
  /** Back, and Escape: one step back (a payment request's review goes back to the start). */
  const goBack = () => {
    const to = previousStep(step, { fromRequest: !!review?.request })
    if (!to || busy) return
    if (step === 'review') closeReview()
    setWantReview(false); setPayStep(to)
  }
  const onPanelKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || busy || scan) return
    if (!previousStep(step, { fromRequest: !!review?.request })) return
    event.preventDefault(); goBack()
  }
  /** Done on Sent: a fresh Pay. */
  const startOver = () => { setPaid(null); setCelebrate(false); setNotice(''); setPayStep('who') }
  /** Pay again on Sent: the same person, on How much. */
  const payAgain = () => { if (!paid) return; const again = paid; setCelebrate(false); pickRow({ recipient: again.recipient, kind: again.kind, name: again.kind === 'identity' && again.name !== short(again.recipient) ? again.name : '' }) }
  const saveSent = () => { if (paid?.saveAs) history.push(`/dashboard/contacts?add=${encodeURIComponent(paid.recipient)}${paid.saveAs.name ? `&name=${encodeURIComponent(paid.saveAs.name)}` : ''}`) }
  // A review opened from anywhere (Next, a link with an amount, a payment request) is step 3 of Pay.
  useEffect(() => { if (!review) return; setPaid(null); setPayStep('review'); if (tab !== 'send') setTab('send') }, [review]) // eslint-disable-line react-hooks/exhaustive-deps
  // A link or code with its amount: the review opens once it can (the recipient read, this wallet's identity known).
  useEffect(() => { if (wantReview && canReview && !review) openReview() }, [wantReview, canReview, review]) // eslint-disable-line react-hooks/exhaustive-deps
  // The step in the URL (replaced, never pushed), once any link's own parameters are taken.
  useEffect(() => {
    if (tab !== 'send') return
    const params = new URLSearchParams(location.search)
    if (params.get('to') || params.get('from') || params.get('scan')) return
    if (params.get('tab') !== 'send' || params.get('step') !== step) history.replace({ pathname: location.pathname, search: paymentsSearch('send', step) })
  }, [tab, step, location.search]) // eslint-disable-line react-hooks/exhaustive-deps
  // A new step: focus goes to its main field (or its heading), and the step is said politely.
  const shownStep = useRef<PayStep | null>(null)
  useEffect(() => {
    if (tab !== 'send') return
    const first = shownStep.current === null
    if (shownStep.current === step) return
    shownStep.current = step
    if (first) return
    setStepNews(t('paystep_announce', { step: stepNumber(step), total: PAY_STEPS.length, title: stepTitle(step) }))
    requestAnimationFrame(() => {
      const field = step === 'who' ? recipientInput.current : step === 'amount' && fixedAmount === undefined ? amountInput.current : null
      ;(field ?? headings[step].current)?.focus()
    })
  }, [tab, step]) // eslint-disable-line react-hooks/exhaustive-deps
  const shownGetPaid = useRef(getPaidStep)
  useEffect(() => {
    if (shownGetPaid.current === getPaidStep) return
    shownGetPaid.current = getPaidStep
    setStepNews(t('paystep_announce', { step: getPaidStep === 'amount' ? 1 : 2, total: 2, title: getPaidStep === 'amount' ? t('paystep_getpaid_amount_title') : t('paystep_getpaid_share_title') }))
    requestAnimationFrame(() => getPaidHeadings[getPaidStep].current?.focus())
  }, [getPaidStep]) // eslint-disable-line react-hooks/exhaustive-deps
  usePageCommands('payments', [
    { id: 'payments.send', title: t('cmd_payments_send'), section: 'page', icon: ArrowUpRightIcon, keywords: ['pay'], perform: goSend },
    { id: 'payments.receive', title: t('cmd_payments_receive'), section: 'page', icon: ArrowDownLeftIcon, keywords: ['get paid', 'request'], perform: () => { setTab('receive'); setError('') } },
    ...(receiveLink ? [{ id: 'payments.copy-link', title: t('cmd_payments_copy_link'), section: 'page', icon: CopyOutlineIcon, perform: () => void copyFromCommand(receiveLink, t) } satisfies Command] : []),
    { id: 'payments.scan', title: t('cmd_payments_scan'), section: 'page', icon: QrCodeOutlineIcon, keywords: ['camera', 'code'], perform: () => { setTab('send'); setScan(true) } },
    ...(messageBoxAvailable ? [{ id: 'payments.check-requests', title: t('payments_v2_cmd_check_requests'), section: 'page', icon: RefreshIcon, keywords: ['inbox', 'pending'], perform: () => { setInboxTab('requests'); requestAnimationFrame(() => showCard(requestsCard.current)); void checkNow() } } satisfies Command] : []),
    // Pay again only fills in the form: paying still needs Review payment, then Pay.
    ...recents.slice(0, 3).map(row => ({ id: `payments.pay-again.${row.recipient}`, title: t('payments_v2_cmd_pay_again', { name: row.name || short(row.recipient) }), section: 'page', icon: ArrowUpRightIcon, keywords: ['recent', 'again'], perform: () => pickRecent(row) } satisfies Command)),
  ], [t, receiveLink, location.pathname, recents, messageBoxAvailable, refresh])
  const pending = outgoing.filter(row => !row.delivered)
  /**
   * First-time and look-alike recipients (recipientCheck.ts), for keys, addresses and the name a
   * person was picked by. Known: contacts (and their names), people paid from here, and the keys
   * and addresses this wallet sent to; an address that only ever paid this wallet (from-address)
   * is compared against but never trusted, since that is how poisoned addresses get into a history.
   */
  const knownPayees = useMemo(() => knownRecipients({ contacts, recents, actions: overview.actions }), [contacts, recents, overview.actions])
  const targetCheck = useMemo(() => target && !ownIdentity ? checkRecipient(recipientRefs(target, recipientLabel), knownPayees) : null, [target, ownIdentity, recipientLabel, knownPayees])
  const lookAlike = targetCheck?.lookalikeOf ?? null
  const reviewCheck = useMemo(() => review ? checkRecipient(recipientRefs(review.target, review.name), knownPayees) : null, [review, knownPayees])
  /** The review's Pay becomes "Pay anyway" while this shows. */
  const reviewLookAlike = reviewCheck?.lookalikeOf ?? null
  /** The amount alone is more than the balance (the fee comes on top), so Pay could only fail. */
  const shortOfFunds = !!review && !busy && overview.balance !== null && review.amount > overview.balance
  /** The review names the fee too (the same estimate, or Max's exact fee). */
  const reviewPreview = review && feeRate ? payPreview({ amount: review.amount, balance: overview.balance, coins, rate, max }) : null
  const savedForReview = review?.target.kind === 'identity' ? pending.find(row => row.recipient === review.target.recipient) : undefined
  // Do not silently repeat a pending handoff when someone pastes a fresh link.
  const previous = review?.target.kind === 'identity' && !review.request
    ? repeatCandidate(outgoing, review.target.recipient, review.amount)
    : undefined
  const repeat = previous ? previous === repeatTx : undefined
  /** Said as soon as it is typed, not only in the review (which still holds Pay back); with the fee, once typing pauses. */
  const overBalance = !review && validAmount(sendAmount) && overview.balance !== null && (sendAmount! > overview.balance || (sendAmount === settledAmount && !!preview?.over))
  /** What this person was paid last time (a quick amount on step 2). */
  const lastPaidTarget = target ? recents.find(row => sameRecipient(row.recipient, target.recipient))?.lastAmount ?? null : null
  /** Someone this wallet never paid (and who imitates no one): step 1 says so, quietly. */
  const firstTimeTarget = contactsLoaded && !!targetCheck?.firstTime && !lookAlike
  /** Why this recipient can't be paid from here (said on steps 1 and 2). */
  const issueAlerts = <>{ownIdentity && <Alert severity="warning">{t('payy_own_wallet')}</Alert>}{target?.kind === 'identity' && identityIssue && <Alert severity="warning">{identityIssue}</Alert>}</>
  /** The key check found this saved person's certified name on another key (said on steps 1 and 2, and in the review). */
  const keyChangedAlert = !review && keyCheck?.result === 'changed' && target && sameRecipient(keyCheck.recipient, target.recipient)
    ? <Alert severity="warning" action={<Button color="inherit" size="small" disabled={busy} onClick={() => payNewKey(keyCheck.newKey)}>{t('contacts_key_use_new')}</Button>}>{t('contacts_key_changed', { name: recipientLabel || short(target.recipient), certified: keyCheck.newName })}</Alert>
    : null
  // What is waiting on the user, first thing on the page; each item moves to its card.
  const failedArrivals = messageBoxReceived.filter(record => record.status === 'failed').length
  const [hideAmounts] = useHideBalance()
  const failedRecords = messageBoxReceived.filter(record => record.status === 'failed').slice(0, 20)
  // Incoming payments as the wallet has them (any route), newest first; pending ones say so.
  const incoming = useMemo(() => overview.actions.filter(action => action.satoshis > 0).slice(0, 8), [overview.actions])
  const incomingPending = incoming.filter(action => activityState(action.status) === 'pending').length
  /** A tab's count, as on Activity's tabs: a plain grey number (orange badges are for what needs attention). */
  const plainCount = { marginInlineStart: 0.75, fontVariantNumeric: 'tabular-nums', color: 'text.secondary', fontWeight: 500 } as const
  const attention = [
    ...(pending.length ? [{ key: 'saved', tone: 'warning.main', label: t('payments_v2_status_saved', { count: pending.length }), show: () => showCard(savedCard.current) }] : []),
    ...(messageBoxAvailable && requests.length ? [{ key: 'requests', tone: 'info.main', label: t('payments_v2_status_requests', { count: requests.length }), show: () => { setInboxTab('requests'); requestAnimationFrame(() => showCard(requestsCard.current)) } }] : []),
    ...(failedArrivals ? [{ key: 'arrivals', tone: 'warning.main', label: t('payments_v2_status_arrivals', { count: failedArrivals }), show: () => { setInboxTab('arrived'); requestAnimationFrame(() => showCard(arrivedCard.current)) } }] : []),
  ]
  const mac = isMacPlatform()
  if (!wallet) return <Alert severity="info">{t('payy_unlock')}</Alert>
  // The same page width as Wallet, Activity, Apps and Settings.
  return <Box sx={{ maxWidth: 880, pb: 5 }}>
    <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2 }}><Box><Typography variant="h1">{t('a11y_page_payments')}</Typography><Typography color="text.secondary" sx={{ mt: 1 }}>{t('payy_subtitle')}</Typography></Box>{/* Mainnet is the norm and the header says it; a test network is called out here too. The review always names the network. */}{chain !== 'main' && <Chip size="small" label={networkLabel(chain)} sx={theme => ({ ...tonal(theme), fontWeight: 600, color: 'warning.main', bgcolor: alpha(theme.palette.warning.main, 0.12) })} />}</Stack>
    {attention.length > 0
      ? <Stack direction="row" gap={1} flexWrap="wrap" sx={{ mb: 3 }} aria-label={t('payments_v2_status_label')} component="nav">{attention.map(item => <Chip key={item.key} clickable onClick={item.show} label={item.label} icon={<Box component="span" aria-hidden="true" sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: item.tone, ml: '10px !important' }} />} sx={{ bgcolor: 'background.paper', fontWeight: 500 }} />)}</Stack>
      : null}
    {/* A first payment ever is celebrated on the Sent step. */}
    {/* While the review step is open it shows the error itself. */}
    {error && !review && <Alert severity="error" onClose={() => setError('')} sx={{ mb: 2 }}>{error}</Alert>}
    {outboxUnreadable && <Alert severity="warning" sx={{ mb: 2 }}>{t('payy_outbox_unreadable')}</Alert>}
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1.3fr) minmax(0, .9fr)' }, gap: 3, alignItems: 'start' }}>
      {/* As wide as the page (880px, like the other views). */}
      <Paper elevation={0} sx={{ ...card, width: '100%' }}>
        {/* Pay and Get paid as two wide picture tabs: each takes half the width, its picture above its
            name, and the same sliding pill as every tab in the app marks the chosen one. Only the
            chosen picture moves. ⌘N and ⌘⇧N are on the tabs for assistive tech and in the menus. */}
        <Tabs value={tab} onChange={(_, value) => { setTab(value); setError('') }} variant="fullWidth" aria-label={t('payy_options')}
          sx={theme => ({ ...pillTabs(theme), alignSelf: 'stretch', mb: 3, borderRadius: 4, '& .MuiTabs-indicator': { ...(pillTabs(theme) as any)['& .MuiTabs-indicator'], borderRadius: 3.5 },
            '& .MuiTab-root': { ...(pillTabs(theme) as any)['& .MuiTab-root'], flex: 1, borderRadius: 3.5, py: 0.75, px: 1, minHeight: 0, gap: 0.25, fontSize: '0.95rem' },
            '& .MuiTab-root:not(.Mui-selected) .tab-art': { opacity: 0.55, filter: 'saturate(0.6)' }, '& .tab-art': { transition: 'opacity 200ms ease' } })}>
          <Tab value="send" id="payments-tab-send" aria-controls="payments-panel-send" aria-keyshortcuts={ariaKeyShortcuts('mod+N', mac)}
            label={<Stack alignItems="center" gap={0.25} component="span"><Box className="tab-art" component="span" sx={{ display: 'block', maxWidth: '100%', overflow: 'hidden' }}><PayTabArt active={tab === 'send'} /></Box>{t('home_pay')}</Stack>} />
          <Tab value="receive" id="payments-tab-receive" aria-controls="payments-panel-receive" aria-keyshortcuts={ariaKeyShortcuts('mod+shift+N', mac)}
            label={<Stack alignItems="center" gap={0.25} component="span"><Box className="tab-art" component="span" sx={{ display: 'block', maxWidth: '100%', overflow: 'hidden' }}><GetPaidTabArt active={tab === 'receive'} /></Box>{t('home_get_paid')}</Stack>} />
        </Tabs>
        {TtnTokenInvoice && isEpicColorBridgeEnabled(chain) && !switchingNetwork && identity && wallet && context.wallet && !useRemoteStorage && (
          <React.Suspense fallback={<CircularProgress size={20} aria-label="Opening token invoices" />}>
            <TtnTokenInvoice
              key={identity}
              wallet={context.wallet}
              colorWallet={wallet}
              identity={identity}
              originator={adminOriginator}
              readIssuanceRate={async () => {
                const { exact, rate } = await loadFeeRate(chain, !!useRemoteStorage, window.electronAPI?.fees)
                return exact ? rate : undefined
              }}
              confirmIssuance={(limit, paid) => payAuth.verify({
                title: paid ? 'Finish this 29-unit invoice?' : 'Issue this 29-unit invoice?',
                description: (paid
                  ? 'Setup cost ' + paid + ' TTN sats. Up to ' + (limit - paid) + ' more, including fees. '
                  : 'Up to ' + limit + ' TTN sats in total, including fees. ') + invoicePasswordHint
              })}
            />
          </React.Suspense>
        )}
        {TtnColorPanel && isTtnColorBridgeEnabled(chain) && !switchingNetwork && identity && wallet && (
          <React.Suspense fallback={<CircularProgress size={20} aria-label="Opening 1Color" />}>
            <TtnColorPanel
              key={identity}
              wallet={wallet}
              account={!useRemoteStorage && context.wallet ? { wallet: context.wallet, identity } : undefined}
              overlayUrl={COLOR_TTN_BRIDGE}
              beginOperation={beginUserWalletOperation}
            />
          </React.Suspense>
        )}
        {import.meta.env.DEV && !isEpicColorBridgeEnabled(chain) &&
          (import.meta.env.VITE_EPIC_TTN === '1'
            ? chain === 'ttn'
            : import.meta.env.VITE_EPIC_LOCAL === '1' && chain === 'main') && !switchingNetwork && identity && context.wallet &&
          (tab === 'receive' || step === 'who') && (
            <LocalEpicInvoice
              key={tab + identity}
              identity={identity}
              role={tab === 'send' ? 'payer' : 'issuer'}
              wallet={context.wallet}
              originator={adminOriginator}
              confirmPayment={payAuth.confirm}
              confirmIssuance={() => payAuth.verify({
                title: 'Issue this EPIC invoice?',
                description: invoicePasswordHint
              })}
            />
          )}
        {tab === 'send' && <Box ref={sendPanel} role="tabpanel" id="payments-panel-send" aria-labelledby="payments-tab-send" onKeyDown={onPanelKeyDown}>
          {step === 'who' && <PayWho headingRef={headings.who} step={1} total={PAY_STEPS.length} now={now} lists={lists} onPick={pickRow} onForget={row => forgetRecent({ ...row, lastAmount: row.lastAmount ?? 0, lastPaidAt: row.lastPaidAt ?? 0 })} pasteProblem={pasteProblem}
            search={<Autocomplete freeSolo options={recipientOptions} loading={identitySearch.isLoading} inputValue={recipientLabel || recipient} value={null} filterOptions={options => options} getOptionLabel={(option: any) => typeof option === 'string' ? option : option.name || short(option.identityKey)} onInputChange={changeRecipient} onChange={(_, value) => { if (value && typeof value !== 'string') pickRow({ recipient: value.identityKey, kind: IDENTITY_KEY.test(value.identityKey) ? 'identity' : 'address', name: value.name }); else if (typeof value === 'string') continueWho() }} noOptionsText={t('payy_no_options')} renderOption={(props, option) => <li {...props} key={option.identityKey}><Box sx={{ marginInlineEnd: 1.5, display: 'flex' }}><SigilFace recipient={option.identityKey} kind={IDENTITY_KEY.test(option.identityKey) ? 'identity' : 'address'} photo={option.avatarURL || undefined} size={34} /></Box><Box><Typography variant="subtitle2">{option.name || short(option.identityKey)}</Typography><Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25 }}>{[option.badgeLabel, option.name ? short(option.identityKey) : ''].filter(Boolean).join(' · ') || t('contacts_kind_identity_key')}</Typography></Box></li>} renderInput={params => <TextField {...params} inputRef={recipientInput} onFocus={offerClipboard} label={t('payy_recipient')} placeholder={t('payy_recipient_placeholder')} error={!!recipient && !target && looksLikeCode} helperText={target ? undefined /* the card below says who it is */ : recipient ? looksLikeCode ? targetError : <Trans i18nKey="payy_recipient_choose" components={{ id: <IdentifierTerm about="theirs" /> }} /> : <Trans i18nKey="payy_recipient_help" components={{ id: <IdentifierTerm about="theirs" /> }} />} InputProps={{ ...params.InputProps, endAdornment: <>{identitySearch.isLoading && <CircularProgress size={18} aria-label={t('a11y_pay_searching_people')} />}{params.InputProps.endAdornment}{/* Empty: scan a code from here (the clear button takes its place once something is typed). */}{!recipient && <Button size="small" onClick={() => setScan(true)} startIcon={<QrCodeOutlineIcon sx={{ fontSize: '18px !important' }} />} sx={{ ...tonal, marginInlineEnd: 0.5, flexShrink: 0, borderRadius: 99, px: 1.5, color: 'text.primary', whiteSpace: 'nowrap' }}>{t('paystep_scan')}</Button>}</> }} />} />}
            offer={clipOffer && !recipient && <Chip sx={tonal} icon={<CopyOutlineIcon aria-hidden="true" sx={{ fontSize: 16 }} />} label={t('pay_clipboard_offer', { value: short(clipOffer) })} title={clipOffer} onClick={() => { const value = clipOffer; setClipOffer(null); changeRecipient(undefined as never, value, 'input'); recipientInput.current?.focus() }} />}
            chosen={target ? <Stack spacing={1.5}>
              <Box sx={{ ...row, py: 1.5, display: 'flex', alignItems: 'center', gap: 1.5 }}>
                <SigilFace recipient={target.recipient} kind={target.kind} photo={targetContact?.avatarURL} size={40} />
                <Box sx={{ minWidth: 0, flex: 1 }}><Typography variant="subtitle2" noWrap title={target.recipient}>{recipientChip.name}</Typography><Typography variant="caption" component="p" color="text.secondary" noWrap sx={{ fontVariantNumeric: 'tabular-nums' }}>{recipientChip.detail}{fixedAmount !== undefined && <> · <AmountDisplay>{fixedAmount}</AmountDisplay></>}</Typography></Box>
                <Button variant="contained" onClick={continueWho} disabled={ownIdentity} endIcon={<ArrowForwardIcon />}>{t('paystep_continue')}</Button>
              </Box>
              {target?.note && <Typography variant="body2" sx={{ ...row, py: 1.25, overflowWrap: 'anywhere' }}>{t('payy_for', { note: target.note })}</Typography>}
              {lookAlike && target && <LookAlikeAlert address={target.recipient} known={lookAlike} />}
              {firstTimeTarget && <Alert severity="info" role="status">{t(target.kind === 'address' ? 'paystep_new_address' : 'pay_recipient_first_time')}</Alert>}
              {issueAlerts}
              {keyChangedAlert}
            </Stack> : null} />}
          {step === 'amount' && target && <PayAmount headingRef={headings.amount} step={2} total={PAY_STEPS.length} onBack={goBack} onChangeWho={goBack}
            who={recipientChip}
            amountField={<AmountInput swapState={sendUnit} inputRef={amountInput} valueSats={sendAmount} onChangeSats={changeAmount} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && !event.metaKey && !event.ctrlKey) { event.preventDefault(); openReview() } }} label={t('activity_filters_amount')} fullWidth disabled={fixedAmount !== undefined} error={overBalance} helperText={fixedAmount !== undefined ? t('payy_amount_fixed') : undefined} sx={bigAmount}
              InputProps={fixedAmount !== undefined ? undefined : { endAdornment: <InputAdornment position="end"><Button size="small" sx={[tonal, { minWidth: 56, fontWeight: 600 }]} onClick={() => void fillMax()} disabled={maxBusy || busy || switchingNetwork || overview.balance === 0} aria-busy={maxBusy} title={t('payx_max_hint')} aria-describedby="payments-max-hint">{maxBusy ? <CircularProgress size={16} aria-label={t('payx_max_working')} /> : t('payx_max')}</Button><Box component="span" id="payments-max-hint" sx={visuallyHidden}>{t('payx_max_hint')}</Box></InputAdornment> }} />}
            quick={fixedAmount !== undefined ? [] : quickAmounts(lastPaidTarget).map(row => ({ sats: row.sats, label: row.last ? t('payments_v2_same_as_last', { amount: formatAmount(row.sats) }) : formatAmount(row.sats) }))} onQuick={sats => { changeAmount(sats); amountInput.current?.focus() }}
            feeLine={preview && !preview.over && validAmount(sendAmount) && sendAmount === settledAmount ? <>{t(preview.exact ? 'payx_fee' : 'payx_fee_about')} <AmountDisplay>{preview.fee}</AmountDisplay> · {t('paystep_left_after')} <AmountDisplay>{preview.after}</AmountDisplay></> : overview.balance === null ? '\u00a0' : <>{t('payments_v2_available')} <AmountDisplay>{overview.balance}</AmountDisplay></>}
            linkNote={target.note} note={payNote} onNote={setPayNote} noteOpen={noteOpen} onOpenNote={() => setNoteOpen(true)} noteAllowed={target.kind === 'identity'} onEnter={openReview}
            alerts={<>{maxProblem && <Alert severity="warning">{maxProblem}</Alert>}{issueAlerts}{keyChangedAlert}{overBalance && <Alert severity="warning" action={fixedAmount === undefined && preview?.over && preview.max > 0 ? <Button color="inherit" size="small" disabled={maxBusy} onClick={() => void fillMax()}>{t('payx_use_max')}</Button> : undefined}>{preview?.over && preview.max > 0 ? t('payx_over_max', { max: formatAmount(preview.max) }) : preview?.over ? t('payx_nothing_to_send') : t('pay_insufficient_funds')}</Alert>}</>}
            next={<Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}><Button variant="contained" size="large" endIcon={<ArrowForwardIcon />} sx={{ flex: 1 }} aria-keyshortcuts={submitKeyShortcuts()} disabled={!target || ownIdentity || !validAmount(sendAmount) || busy || maxBusy || switchingNetwork || !identity || target.kind === 'identity' && !!identityIssue} onClick={openReview}>{t('paystep_next')}</Button><SubmitHint /></Box>} />}
          {step === 'review' && review && <PayReview headingRef={headings.review} step={3} total={PAY_STEPS.length} review={review} photo={findContact(contacts, review.target.recipient)?.avatarURL} preview={reviewPreview} note={review.request || review.target.kind !== 'identity' ? '' : cleanNote(payNote)} chain={chain} busy={busy} reaching={reaching} cancelling={cancelling} switchingNetwork={switchingNetwork} fallback={fallback} shortOfFunds={shortOfFunds} error={error} repeat={repeat} onRepeat={value => setRepeatTx(value ? previous : '')} savedSats={savedForReview ? savedForReview.amount.toLocaleString(i18n.language) : undefined} reviewLookAlike={reviewLookAlike} reviewFirstTime={contactsLoaded && !!reviewCheck?.firstTime && !reviewLookAlike} keyCheck={keyCheck} payLabel={t('debit_check')} send={send} closeReview={closeReview} onBack={goBack} cancelReaching={cancelReaching} payNewKey={payNewKey} />}
          {step === 'sent' && paid && <PaySent headingRef={headings.sent} sent={paid} first={celebrate} onDone={startOver} onPayAgain={payAgain} onSave={saveSent} />}
        </Box>}
        {/* The Pay steps' news, kept out of Get paid (where it would be about the other tab). */}
        <Box sx={visuallyHidden} role="status" aria-live="polite">{tab === 'send' ? stepNews : ''}</Box>
        {tab === 'receive' && <Stack spacing={3} role="tabpanel" id="payments-panel-receive" aria-labelledby="payments-tab-receive" onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented && receiveKind === 'wallet' && getPaidStep === 'share') { event.preventDefault(); setGetPaidStep('amount') } }}>
          <ToggleButtonGroup size="small" fullWidth exclusive sx={segmented} value={receiveKind} onChange={(_, value) => { if (value) setReceiveKind(value) }} aria-label={t('payy_receive_type')}><ToggleButton value="wallet">{t('payy_wallet_payment')}</ToggleButton><ToggleButton value="address">{t('contacts_kind_address')}</ToggleButton></ToggleButtonGroup>
          {receiveKind === 'address' ? identity && <AddressReceive key={`${identity}:${chain}`} identity={identity} onSuccess={notify} /> : getPaidStep === 'amount'
            ? <GetPaidAmount swapState={requestUnit} headingRef={getPaidHeadings.amount} amount={requestAmount} onAmount={setRequestAmount} note={linkNote} onNote={setLinkNote} onNext={() => setGetPaidStep('share')} onSkip={() => { setRequestAmount(null); setLinkNote(''); setGetPaidStep('share') }} />
            : <>
            <StepHeader ref={getPaidHeadings.share} id="getpaid-share-title" title={t('paystep_getpaid_share_title')} step={2} total={2} onBack={() => setGetPaidStep('amount')} backLabel={t('paystep_change_amount')} />
            {identity ? <Box sx={{ textAlign: 'center' }}>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2, mx: 'auto', maxWidth: 380, textWrap: 'balance' }}>{t('payments_v2_get_paid_lead')}</Typography>
              {(validAmount(requestAmount) || cleanNote(linkNote)) && <Typography variant="subtitle1" component="p" sx={{ mb: 2, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>{[validAmount(requestAmount) ? t('paystep_asking', { amount: formatAmount(requestAmount) }) : '', cleanNote(linkNote) ? t('payy_for', { note: cleanNote(linkNote) }) : ''].filter(Boolean).join(' · ')}</Typography>}
              {/* QR codes stay dark on a white tile in both modes so they scan. */}<Box sx={{ display: 'inline-flex', p: 1.5, bgcolor: receiveLink ? '#fff' : 'background.paper', borderRadius: 3 }}>{receiveLink ? <QRCodeSVG value={receiveLink} size={220} level="M" marginSize={2} role="img" aria-label={t('payy_qr_label')} /> : <Box sx={{ width: 220, height: 220, display: 'grid', placeItems: 'center', px: 3 }}><Typography color="text.secondary" variant="body2">{t('payy_qr_invalid')}</Typography></Box>}</Box>
              {identityLabel && <Typography variant="subtitle1" sx={{ mt: 2 }}>{identityLabel}</Typography>}
              <Stack direction="row" alignItems="flex-start" justifyContent="center" gap={0.5} sx={{ mt: identityLabel ? .5 : 2, mx: 'auto', maxWidth: 420 }}><Typography variant="caption" component="p" title={identity} sx={{ whiteSpace: 'nowrap', fontFamily: theme => theme.fonts.mono, color: 'text.secondary', pt: .5, minWidth: 0 }}>{/* One line, cut in the middle so both ends can be checked; the copy button has it all. */}{`${identity.slice(0, 16)}…${identity.slice(-16)}`}</Typography><CopyButton value={identity} label={t('pay_copy_identity_key')} /></Stack>
              <Box sx={{ mt: 2.5, display: 'flex', justifyContent: 'center' }}><CopyTextButton variant="contained" size="large" value={receiveLink} disabled={!receiveLink} copiedMessage={t('pay_link_copied')} sx={{ minWidth: 240 }}>{t('cmd_payments_copy_link')}</CopyTextButton></Box>
            </Box> : !error && <SkeletonRegion label={t('pay_loading_identity')} sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1.5 }}><SkeletonBlock width={246} height={246} radius={12} /><SkeletonBlock width="70%" height={10} sx={{ mt: 1 }} /><SkeletonBlock width={240} height={42} radius={8} /></SkeletonRegion>}
            <Box sx={{ ...row, display: 'flex', alignItems: 'flex-start', gap: 1.5 }} aria-live="polite"><Box aria-hidden="true" sx={{ width: 10, height: 10, mt: .75, borderRadius: '50%', flexShrink: 0, bgcolor: LIVE_DOT[live.tone], boxShadow: theme => live.tone === 'on' ? `0 0 0 4px ${alpha(theme.palette.success.main, 0.18)}` : 'none' }} /><Box sx={{ flex: 1, minWidth: 0 }}><Typography variant="subtitle1">{live.title}</Typography>{live.body && <Typography variant="body2" color="text.secondary" sx={{ mt: .25 }}>{live.body}</Typography>}</Box>{(live.tone === 'off' || live.tone === 'error') && <Button size="small" onClick={() => history.push('/dashboard/settings/advanced#direct-payments')}>{t('a11y_page_settings')}</Button>}</Box>
            {!messageBoxAvailable ? <Alert severity="info">{t('payy_receive_offline')}</Alert> : <>
              {/* Turning on wallet discovery is suggested in the announcement bar (opt-in: it costs a fee and is public). */}
              <Box component="details" open={requestOpen} onToggle={(event: React.SyntheticEvent<HTMLDetailsElement>) => setRequestOpen(event.currentTarget.open)} sx={{ ...row, '& > summary': { listStyle: 'none', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }, '& > summary::-webkit-details-marker': { display: 'none' }, '&[open] .chevron': { transform: 'rotate(180deg)' } }}><Typography component="summary" variant="subtitle1" sx={{ cursor: 'pointer', borderRadius: 1, '&:focus-visible': { outline: '2px solid', outlineColor: theme => theme.tokens.focusRing, outlineOffset: 2 } }}>{t('payy_request_title')}<ChevronDownIcon className="chevron" aria-hidden="true" sx={{ fontSize: 18, color: 'text.secondary', transition: 'transform .15s' }} /></Typography><Stack spacing={2} sx={{ pt: 2 }}><TextField label={t('payy_request_who')} fullWidth autoComplete="off" value={requestRecipient} onChange={event => setRequestRecipient(event.target.value)} /><TextField label={t('payy_request_for')} fullWidth value={requestDescription} inputProps={{ maxLength: 200 }} onChange={event => setRequestDescription(event.target.value)} /><Button sx={tonal} disabled={!validAmount(requestAmount) || !requestRecipient || busy || switchingNetwork} onClick={sendRequest}>{busy ? t('payy_sending') : t('payy_request_send')}</Button>{!validAmount(requestAmount) && <Button size="small" onClick={() => setGetPaidStep('amount')} sx={{ alignSelf: 'flex-start' }}>{t('paystep_request_add_amount')}</Button>}<Typography variant="caption" color="text.secondary">{t('payy_request_hint')}</Typography></Stack></Box>
            </>}
          </>}
        </Stack>}
      </Paper>
      <Stack spacing={3}>
        {pending.length > 0 && <Box ref={savedCard} tabIndex={-1} component="section" aria-labelledby="payments-saved-title" sx={{ outline: 'none' }}><SectionHead id="payments-saved-title" marker="warning.main" title={t('payy_saved_title')} description={t('payy_saved_body')} /><Paper elevation={0} sx={group}>{pending.map(payment => <Box key={payment.txid} sx={groupRow}><Typography variant="subtitle1" sx={{ fontVariantNumeric: 'tabular-nums' }}><AmountDisplay>{payment.amount}</AmountDisplay></Typography><Typography color="text.secondary" variant="caption" title={payment.recipient} sx={{ display: 'block', mt: 0.25 }}>{t(payment.via === 'direct' ? 'payy_saved_to_direct' : 'payy_saved_to_box', { who: short(payment.recipient) })}</Typography><Stack direction="row" spacing={1} useFlexGap sx={{ mt: 1, flexWrap: 'wrap' }}><Button size="small" sx={tonal} disabled={busy || !messageBoxAvailable || switchingNetwork} onClick={async () => { if (mutationLock.current) return; mutationLock.current = true; setBusy(true); try { await deliver(payment); toast.info(t('payy_sent_message_box')); void refresh() } catch (error) { setError((error as Error).message || t('payy_still_pending')) } finally { mutationLock.current = false; setBusy(false) } }}>{t('payy_retry_box')}</Button>{!payment.request && <Button size="small" sx={tonal} disabled={busy || !!deliveryProblem('direct', { messageBoxAvailable, directPay }) || switchingNetwork} onClick={() => void retryDirect(payment)}>{t('payy_retry_direct')}</Button>}</Stack></Box>)}</Paper></Box>}
        {outboxKey && !outboxUnreadable && <ReceiptRecovery key={outboxKey} rows={outgoing.filter(canShareReceipt)}
          chain={chain} disabled={busy || switchingNetwork || !messageBoxAvailable} share={shareReceipt} />}
        {identity && <KeptDirectPayments identity={identity} chain={chain} />}
        {/* Requests and arrivals share one place, as tabs (like Apps' Connected / Discover). */}
        <Box component="section" aria-labelledby="payments-inbox-title" sx={{ outline: 'none' }}>
          <Typography id="payments-inbox-title" component="h2" sx={visuallyHidden}>{t('payments_v2_inbox_title')}</Typography>
          <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1} sx={{ mb: 1.25, px: 0.5, minHeight: 42 }}>
            <Tabs value={inboxTab} onChange={(_, next: 'requests' | 'arrived') => setInboxTab(next)} aria-label={t('payments_v2_inbox_title')} sx={pillTabs}>
              <Tab value="requests" id="payments-tab-requests" aria-controls="payments-inbox-panel" label={<Box component="span" sx={{ display: 'inline-flex', alignItems: 'center' }}>{t('payments_v2_tab_requests')}{(requestsLoaded || !messageBoxAvailable) && <Box component="span" sx={plainCount}>{requests.length}</Box>}</Box>} />
              <Tab value="arrived" id="payments-tab-arrived" aria-controls="payments-inbox-panel" label={<Box component="span" sx={{ display: 'inline-flex', alignItems: 'center' }}>{t('payments_v2_tab_arrived')}{!(overview.loading && !overview.actions.length) && <Box component="span" sx={plainCount}>{incoming.length + failedRecords.length}</Box>}{failedArrivals > 0 && <Box component="span" sx={{ ...tabCount, color: theme => theme.tokens.textOnAccent, bgcolor: theme => theme.tokens.warning }}>{failedArrivals}</Box>}</Box>} />
            </Tabs>
            {inboxTab === 'requests' && <Button size="small" aria-busy={refreshing} startIcon={refreshing ? <CircularProgress size={15} aria-hidden="true" /> : <RefreshIcon />} onClick={() => void checkNow()} disabled={!messageBoxAvailable || refreshing || switchingNetwork}>{t('header_refresh')}</Button>}
          </Stack>
          {inboxTab === 'arrived' && <Typography variant="body2" color="text.secondary" sx={{ px: 1, mb: 1.25, textWrap: 'balance' }}>{t('payments_v2_arrived_body')}</Typography>}
          <Box id="payments-inbox-panel" role="tabpanel" aria-labelledby={inboxTab === 'requests' ? 'payments-tab-requests' : 'payments-tab-arrived'}>
            {inboxTab === 'requests'
              ? <Paper ref={requestsCard} tabIndex={-1} elevation={0} sx={{ ...group, outline: 'none' }}>
          {/* A failed refresh over requests already shown keeps them, with the problem above. */}
          {inboxError && requests.length > 0 && <Alert severity="warning" sx={{ mb: 2 }}>{inboxError}</Alert>}
          {!messageBoxAvailable ? <Box sx={{ p: GROUP_PX }}><EmptyState compact headingComponent="h3" art={<RequestsArt scale={0.75} disconnected />} title={t('payy_not_connected')} body={t('payy_not_connected_body')} /></Box> : inboxError && requests.length === 0 ? <Box sx={{ p: GROUP_PX }}><LoadFailed compact title={t('pay_requests_load_failed')} body={inboxError} onRetry={() => { requestsCard.current?.focus(); void refresh() }} /></Box> : !requestsLoaded ? <SkeletonRegion label={t('pay_loading_requests')} sx={{ p: GROUP_PX }}><SkeletonList count={2} icon={false} divided={false} /></SkeletonRegion> : requests.length === 0 ? <Box sx={{ p: GROUP_PX }}><EmptyState compact headingComponent="h3" art={<RequestsArt scale={0.75} />} title={t('payy_no_requests')} body={t('payy_no_requests_body')} /></Box> : <Box>{requests.map(request => { const expiry = requestExpiry(request.expiresAt, now, i18n.language); return <Box key={request.messageId} sx={groupRow}><Stack direction="row" alignItems="baseline" justifyContent="space-between" gap={1}><Typography variant="caption" component="p" color="text.secondary" title={request.sender}>{t('payy_request_from', { who: short(request.sender) })}</Typography><Typography variant="caption" component="p" title={new Date(request.expiresAt).toLocaleString(i18n.language)} sx={{ flexShrink: 0, fontVariantNumeric: 'tabular-nums', color: expiry.expired ? 'error.main' : expiry.soon ? 'warning.main' : 'text.secondary', fontWeight: expiry.expired || expiry.soon ? 600 : 400 }}>{expiry.expired ? t('payy_expired') : t('payy_expires', { when: expiry.when })}</Typography></Stack><Typography variant="h4" component="p" sx={{ mt: .5, fontVariantNumeric: 'tabular-nums' }}><AmountDisplay>{request.amount}</AmountDisplay></Typography><Typography variant="body2" sx={{ mt: .5 }}>{request.description}</Typography><Stack direction="row" spacing={1} useFlexGap sx={{ mt: 1.5, flexWrap: 'wrap' }}><Button size="small" sx={tonal} disabled={busy || switchingNetwork || request.expiresAt <= Date.now() || outgoing.some(payment => payment.request?.requestId === request.requestId && payment.recipient === request.sender)} onClick={() => { setError(''); setReview({ target: { kind: 'identity', recipient: request.sender }, amount: request.amount, request, name: short(request.sender) }) }}>{t('payy_review_pay')}</Button><Button size="small" disabled={!!inboxBusy || switchingNetwork} aria-expanded={declining === request.messageId} aria-controls={`payments-decline-${request.messageId}`} onClick={() => declining === request.messageId ? setDeclining('') : openDecline(request.messageId)}>{t('payy_decline')}</Button><Button size="small" disabled={!!inboxBusy || switchingNetwork} onClick={async () => { setInboxBusy(request.messageId); let release: (() => void) | undefined; try { release = beginUserWalletOperation(); await setRequestPermission(request.sender, false); await peerPayClient!.declinePaymentRequest({ request }); notify(t('requests_blocked_toast', { name: findContact(contacts, request.sender) ? contactLabel(findContact(contacts, request.sender)!) : short(request.sender) })); void refresh() } catch (error) { setError((error as Error).message) } finally { release?.(); setInboxBusy('') } }} sx={{ color: theme => theme.tokens.error }}>{t('requests_block')}</Button></Stack>{declining === request.messageId && <Stack id={`payments-decline-${request.messageId}`} spacing={1.5} sx={{ mt: 1.5 }}><TextField size="small" fullWidth inputRef={declineNoteInput} label={t('payy_note_optional')} value={declineNote} inputProps={{ maxLength: 150 }} helperText={t('payy_decline_note_help')} onChange={event => setDeclineNote(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setDeclining('') } }} /><Stack direction="row" spacing={1}><Button size="small" sx={tonal} disabled={!!inboxBusy || switchingNetwork} aria-busy={inboxBusy === request.messageId} onClick={() => void decline(request)}>{t('payy_decline_confirm')}</Button><Button size="small" disabled={inboxBusy === request.messageId} onClick={() => setDeclining('')}>{t('msgbox_cancel')}</Button></Stack></Stack>}</Box> })}</Box>}
          {/* The card's foot: who may send you requests (allowed and blocked), in a sheet. */}
          {messageBoxAvailable && <Button fullWidth onClick={() => setPermissionsOpen(true)} endIcon={<ChevronForwardIcon sx={{ fontSize: 16 }} />} sx={{ borderRadius: 0, py: 1.5, color: 'text.secondary', borderTop: theme => `1px solid ${theme.tokens.hairline}`, '&:hover': { color: 'text.primary', bgcolor: theme => theme.tokens.fillTertiary } }}>
            {t('requests_who_title')}{allowedCount > 0 && <Box component="span" sx={{ ml: 1, fontVariantNumeric: 'tabular-nums', color: 'text.secondary', fontWeight: 500 }}>{t('requests_allowed_count', { count: allowedCount })}</Box>}
          </Button>}
        </Paper>
              : <Paper ref={arrivedCard} tabIndex={-1} elevation={0} sx={{ ...group, outline: 'none' }}>
          {/* Everything that came into this wallet (address, direct and message box payments), from the wallet itself,
              with its real status; message box payments that couldn't be added sit on top, with Retry. */}
          {failedRecords.length > 0 && <Box>{failedRecords.map(record => <Box key={record.messageId} sx={groupRow}><Stack direction="row" alignItems="baseline" justifyContent="space-between" spacing={1}><Typography variant="subtitle1" sx={{ fontVariantNumeric: 'tabular-nums' }}><AmountDisplay>{record.amount}</AmountDisplay></Typography><Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>{new Date(record.at).toLocaleString()}</Typography></Stack><Typography variant="caption" color="text.secondary" title={record.sender} sx={{ display: 'block', mt: 0.25 }}>{t(record.status === 'received' ? 'payy_arrival_added' : 'payy_arrival_not_added', { who: short(record.sender) })}</Typography>{record.status === 'failed' && <><Typography variant="body2" color="warning.main" sx={{ mt: .5 }}>{record.error || t('payy_arrival_failed')}</Typography><Button size="small" sx={[{ mt: 1 }, tonal]} disabled={!!retrying || switchingNetwork} onClick={() => void retryReceived(record.messageId)}>{retrying === record.messageId ? t('payy_retrying') : t('payy_retry')}</Button></>}</Box>)}</Box>}
          {overview.error && <Alert severity="warning" action={<Button disabled={overview.refreshing} onClick={() => void overview.refresh()}>{t('try_again')}</Button>}>{t(overview.stale ? 'collect_refresh_failed' : 'activity_load_failed')}</Alert>}
          {incoming.length > 0
            ? <ActivityList actions={incoming} overview={overview} loading={overview.loading} masked={hideAmounts} skeletonRows={3} />
            : !overview.error && failedRecords.length === 0 && (overview.loading && !overview.actions.length
              ? <ActivityList actions={[]} loading skeletonRows={3} />
              : <Box sx={{ p: GROUP_PX }}><EmptyState compact headingComponent="h3" art={<InboxArt scale={0.75} />} title={t('payments_v2_arrived_empty_title')} body={t('payments_v2_arrived_empty_body')} /></Box>)}
          {/* The card's foot: one full-width link, centred, its hover filling the whole row. */}
          {incoming.length > 0 && <Button fullWidth component={RouterLink} to="/dashboard/activity" endIcon={<ArrowForwardIcon sx={{ fontSize: 16 }} />} sx={{ borderRadius: 0, py: 1.5, color: 'text.secondary', borderTop: theme => `1px solid ${theme.tokens.hairline}`, '&:hover': { color: 'text.primary', bgcolor: theme => theme.tokens.fillTertiary } }}>{t('payments_v2_arrived_all')}</Button>}
        </Paper>}
          </Box>
        </Box>
      </Stack>
    </Box>
    <QrScanner open={scan} onClose={closeScan} onRead={readCode} />
    <RequestPermissionsSheet open={permissionsOpen} onClose={() => setPermissionsOpen(false)} />
    {payAuth.sheet}
  </Box>
}

