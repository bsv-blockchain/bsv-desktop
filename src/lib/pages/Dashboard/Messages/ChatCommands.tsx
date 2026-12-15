/**
 * Running chat commands (BRC-218) typed in this chat's composer, and what only you see.
 *
 * - /pay and /tip open the app's Pay screen filled in (recipient, amount in sats, the memo as the
 *   note); nothing moves until you confirm there. The payment's card goes into the chat with the
 *   command line as its text (`payInChat`). A fiat amount is worked out with a fresh rate (the
 *   bitcoin rate no older than 15 minutes); without one, the command is refused.
 * - /request asks first (it moves nothing), then posts the request card.
 * - /cancel withdraws your request it's applied to, else your one open request in this chat.
 * - /whois, /standing, /help and every error answer here, as local responses: styled apart,
 *   labelled "Only you can see this", dismissible, kept only while this chat is open, never sent or
 *   saved, and left out when the conversation is selected or copied.
 */
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useHistory } from 'react-router-dom'
import { Box, Button, ButtonBase, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, IconButton, Stack, Tooltip, Typography } from '@mui/material'
import { IdentityClient, type WalletInterface } from '@bsv/sdk'
import { useTranslation } from 'react-i18next'
import AmountDisplay from '../../../components/AmountDisplay'
import { ExchangeRateContext } from '../../../components/AmountDisplay/ExchangeRateContextProvider'
import { ChevronDownIcon, ChevronForwardIcon, CloseIcon, CopyOutlineIcon, EyeOffOutlineIcon, PersonAddOutlineIcon } from '../../../components/icons'
import { WalletContext } from '../../../WalletContext'
import { createServices } from '../../../services/createServices'
import { readAutoPay, autoPayThreshold, AUTO_PAY_DAILY_CAP_SATS } from '../../../services/autoPay/autoPaySettings'
import { commandLine, parseCommand, readInput, satsOf, type Amount, type VerbInfo } from '../../../services/messaging/commands'
import type { ChatMessage, ChatSummary, Messenger } from '../../../services/messaging/messenger'
import { chatPayPath, useMessages } from '../../../services/messaging/messagingStore'
import { toast } from '../../../utils/toast'
import { outboxStorageKey, readOutbox, undeliveredTo } from '../Payments/outbox'
import { findContact } from '../Contacts/contactsModel'
import { useContacts } from '../Contacts/useContacts'
import { AgentTag, isAgent } from './agents'
import { errorText, fiatLabel, helpSections, localResponse, openRequests, pushResponse, ratesFrom, recheckRequest, type FiatRate, resolveRecipient, satsLabel, type LocalResponse, type NewResponse, type RunError } from './commandModel'
import { ago } from './messagesModel'
import { formatWith, useNameKind } from './names'
import { PersonLabel, usePersonCard } from './PersonName'
import { PersonAvatar, type FaceOf } from './PersonAvatar'
import { copyText } from './WorkspaceSheets'
import { useNow } from './useNow'
import { useChangeCount } from './useChangeCount'
import { friendlyError } from './errors'

const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace'

/** Rates to the dollar, from the same source as the app's own (fetched only when a command needs one). */
let services: ReturnType<typeof createServices> | null = null
const rateServices = () => (services ??= createServices('main'))
const withTimeout = <T,>(work: Promise<T>, ms: number): Promise<T> => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('timeout')), ms)
  work.then(v => { clearTimeout(timer); resolve(v) }, e => { clearTimeout(timer); reject(e) })
})
const DEFAULT_TIP_SATS = 100

/** The message a /tip or /cancel applies to. */
export interface Bound { id: string; person: string; own: boolean; request?: ChatMessage['request'] }

export function useChatCommands ({ chat, messenger, me, nameOf, bound }: { chat: ChatSummary; messenger: Messenger; me: string; nameOf: (key: string) => string; bound?: Bound | null }) {
  const history = useHistory()
  const { t } = useTranslation()
  const { chain } = useContext(WalletContext)
  const { contacts } = useContacts()
  const rates = useContext(ExchangeRateContext) as { satoshisPerUSD?: number; whenUpdated?: unknown }
  const [responses, setResponses] = useState<LocalResponse[]>([])
  /** a /request waiting on its sheet, with the chat it was typed in (where it goes, and only there) */
  const [asking, setAsking] = useState<{ chat: string; to: string; sats: number; memo?: string; fiat?: { currency: string; value: number } } | null>(null)
  const answer = useRef<((done: boolean) => void) | null>(null)
  /** the chat on screen now: a command that waited (a rate lookup) checks it's still the one it was typed in */
  const openChat = useRef(chat.id)
  openChat.current = chat.id
  // Local responses belong to this chat view only. A /request still waiting to be confirmed is
  // answered no when the chat changes or the view goes, so the composer never waits forever.
  const settle = () => { const done = answer.current; answer.current = null; done?.(false) }
  useEffect(() => { settle(); setResponses([]); setAsking(null) }, [chat.id])
  useEffect(() => settle, [])

  const say = (r: NewResponse) => setResponses(list => pushResponse(list, localResponse(r) as LocalResponse))
  const refuse = (error: RunError) => { say({ kind: 'error', error }); return false }
  /**
   * Satoshis for an amount. Dollars go at the app's bitcoin rate (no older than 15 minutes); any
   * other currency the rate source has goes through its rate to the dollar, fetched now. Without
   * a fresh rate it's refused.
   */
  const toSats = async (amount: Amount): Promise<number | RunError> => {
    const code = 'fiat' in amount ? amount.fiat.currency.toUpperCase() : ''
    const fiat: Record<string, FiatRate> = {}
    if (code && code !== 'USD') {
      try {
        // The rate source refreshes what's older than a day; if that fails it hands back its old copy, which ratesFrom turns down.
        const got = await withTimeout(rateServices().getFiatExchangeRates([code as any]), 5000)
        const perUSD = got.rates?.[code]
        if (typeof perUSD === 'number') fiat[code] = { perUSD, at: got.rateTimestamps?.[code] ?? got.timestamp }
      } catch { /* a currency the source doesn't have, or no answer: refused below */ }
    }
    const perUnit = ratesFrom({ satoshisPerUSD: rates.satoshisPerUSD, whenUpdated: rates.whenUpdated, fiat })
    // No rate: say so. A rate, but no whole number of satoshis from 1 to 21 million BSV: the amount is wrong.
    if ('fiat' in amount && perUnit(code) === undefined) return { error: 'rate', currency: code }
    const sats = satsOf(amount, perUnit)
    if (sats === undefined) return { error: 'amount' }
    return sats
  }
  const openPay = (to: string, sats: number, command: { verb: 'pay' | 'tip'; memo?: string; bound?: string; for?: string }) => {
    history.push(chatPayPath(chat.id, to, { sats, note: command.memo, command: { ...command, label: `@${nameOf(to)}` } }))
  }

  /** Runs a typed command (its text has mention tokens). True when it's done and the composer can clear. */
  const run = async (text: string): Promise<boolean> => {
    const input = readInput(text)
    if (input.kind !== 'command') return false
    const resolve = (token: string) => resolveRecipient(token, { picked: [], people: chat.persons, nameOf, contacts: contacts.filter(c => c.kind === 'identity') })
    // /cancel with nothing it applies to: your one open request in this chat, as on the phone.
    let target = bound
    if (input.verb === 'cancel' && !(bound?.own && bound.request)) {
      const mine = openRequests(messenger.messagesOf(chat.id).filter(m => !m.sending))
      if (mine.length > 1) return refuse({ error: 'whichRequest' })
      if (mine.length === 0) return refuse({ error: 'notYourRequest' })
      target = { id: mine[0].id, person: me, own: true, request: mine[0].request }
    }
    const cmd = parseCommand(input, resolve, target ? { id: target.id } : undefined)
    if ('error' in cmd) return refuse(cmd)
    switch (cmd.verb) {
      case 'help': say({ kind: 'help', topic: cmd.topic }); return true
      case 'standing': say({ kind: 'standing', at: Date.now() }); return true
      case 'whois': say({ kind: 'whois', person: cmd.who.person, at: Date.now() }); return true
      case 'pay': {
        if (cmd.to.person === me) return refuse({ error: 'self' })
        const sats = await toSats(cmd.amount)
        if (typeof sats !== 'number') return refuse(sats)
        openPay(cmd.to.person, sats, { verb: 'pay', memo: cmd.memo })
        return true
      }
      case 'tip': {
        if (!bound) return refuse({ error: 'bind' })
        if (bound.person === me) return refuse({ error: 'self' })
        const sats = await toSats(cmd.amount ?? { sats: DEFAULT_TIP_SATS })
        if (typeof sats !== 'number') return refuse(sats)
        openPay(bound.person, sats, { verb: 'tip', bound: bound.id })
        return true
      }
      case 'request': {
        const to = cmd.to.person
        if (to === me) return refuse({ error: 'self' })
        if (!chat.persons.includes(to)) return refuse({ error: 'notHere', name: nameOf(to) })
        const sats = await toSats(cmd.amount)
        // Another chat was opened while the rate was read (up to 5 s): the sheet would come up
        // there and post this chat's request to its people. Nothing is asked; the draft stays.
        if (openChat.current !== chat.id) return false
        if (typeof sats !== 'number') return refuse(sats)
        // It moves nothing, but it asks someone for money: one look first. A /request still waiting
        // on its sheet is answered "not sent" first, so its composer isn't left waiting for good.
        settle()
        return await new Promise<boolean>(resolve => {
          answer.current = resolve
          setAsking({ chat: chat.id, to, sats, memo: cmd.memo, ...('fiat' in cmd.amount ? { fiat: cmd.amount.fiat } : {}) })
        })
      }
      case 'cancel': {
        if (!target?.own || !target.request || target.request.paid || target.request.cancelled) return refuse({ error: 'notYourRequest' })
        try { await messenger.cancelRequest(chat.id, target.id) } catch (error) { toast.error(friendlyError(error)); return false }
        return true
      }
    }
  }

  /** a confirm is being checked (the rate read again): a second press waits for it */
  const confirming = useRef(false)
  const finishAsking = async (send: boolean) => {
    const a = asking
    if (send && confirming.current) return
    if (send && a?.fiat) {
      // The sheet may have been open a while: the figure is worked out again at today's rate. Moved:
      // the sheet shows the new amount and nothing goes until it's confirmed again. No usable rate: not sent.
      const waiting = answer.current
      confirming.current = true
      const check = recheckRequest(a.sats, await toSats({ fiat: a.fiat }).finally(() => { confirming.current = false }))
      // Cancelled, or another /request took its place, while the rate was read: nothing more to do.
      if (!waiting || answer.current !== waiting) return
      if (check.kind === 'refuse') { settle(); setAsking(null); refuse(check.error); return }
      if (check.kind === 'changed') { setAsking({ ...a, sats: check.sats }); return }
    }
    const done = answer.current
    answer.current = null
    setAsking(null)
    // Only into the chat it was typed in, and only while that chat is the one on screen.
    if (!send || !a || a.chat !== chat.id) { done?.(false); return }
    try {
      await messenger.sendRequest(a.chat, { to: a.to, sats: a.sats, ...(a.memo ? { memo: a.memo } : {}), ...(a.fiat ? { fiat: a.fiat } : {}) }, commandLine('request', [`@${nameOf(a.to)}`, satsLabel(a.sats), a.memo]))
      done?.(true)
    } catch (error) { toast.error(friendlyError(error)); done?.(false) }
  }

  /** Pays a request asked of you: the Pay screen, filled in, then a card that settles it. */
  const payRequest = useCallback((m: ChatMessage) => {
    if (!m.request) return
    // Not paid again from here when: a payment to them for at least this much isn't delivered yet (its
    // delivery is retried from Saved payments), this request was paid from here and its card isn't in
    // the chat yet, or the saved payments can't be read.
    const rows = me ? readOutbox(outboxStorageKey(me, chain)) : []
    if (rows === null || (me && undeliveredTo(rows, m.person, m.request.sats)) || rows.some(row => row.chat?.chat === chat.id && row.chat.for === m.id)) {
      toast.info(t('payy_already_prepared'), { action: { label: t('payy_saved_title'), onClick: () => history.push('/dashboard/payments?tab=send') } })
      return
    }
    history.push(chatPayPath(chat.id, m.person, { sats: m.request.sats, note: m.request.memo, command: { verb: 'pay', for: m.id, memo: m.request.memo, label: `@${nameOf(m.person)}` } }))
  }, [chat.id, nameOf, history, me, chain, t])

  return { run, responses, dismiss: (id: string) => setResponses(list => list.filter(r => r.id !== id)), asking, finishAsking, payRequest }
}

// ── What only you see ────────────────────────────────────────────────────────

export function LocalResponses ({ responses, onDismiss, messenger, me, nameOf, faceOf, chat }: { responses: LocalResponse[]; onDismiss: (id: string) => void; messenger: Messenger; me: string; nameOf: (key: string) => string; faceOf: FaceOf; chat: ChatSummary }) {
  if (!responses.length) return null
  // Capped so the composer under it always stays in view, however short the window; the answer scrolls.
  return <Stack gap={1} sx={{ mb: 1, maxHeight: 'min(35vh, 240px)', overflowY: 'auto', overscrollBehavior: 'contain' }}>
    {responses.map(r => <LocalCard key={r.id} onDismiss={() => onDismiss(r.id)}>
      {r.kind === 'help' && <HelpResponse topic={r.topic} />}
      {r.kind === 'whois' && <WhoisResponse person={r.person} at={r.at} messenger={messenger} me={me} nameOf={nameOf} faceOf={faceOf} />}
      {r.kind === 'standing' && <StandingResponse messenger={messenger} me={me} nameOf={nameOf} chat={chat} />}
      {r.kind === 'error' && <ErrorResponse error={r.error} />}
    </LocalCard>)}
  </Stack>
}

/** The frame every local response shares: apart from messages, said to be yours alone, dismissible, left out of copying the chat. */
function LocalCard ({ children, onDismiss }: { children: ReactNode; onDismiss: () => void }) {
  const { t } = useTranslation()
  return <Box role="region" aria-label={t('msg_cmd_only_you')} data-local-response
    sx={{ position: 'relative', px: 2, py: 1.5, borderRadius: 3, border: '1px dashed', borderColor: theme => theme.tokens.separator, bgcolor: theme => theme.tokens.fillTertiary, userSelect: 'none' }}>
    <Stack direction="row" alignItems="center" gap={0.75} sx={{ mb: 1, pr: 4, color: 'text.secondary' }}>
      <EyeOffOutlineIcon aria-hidden sx={{ fontSize: 14 }} />
      <Typography variant="caption">{t('msg_cmd_only_you')}</Typography>
    </Stack>
    <Tooltip title={t('msg_cmd_dismiss')}><IconButton size="small" onClick={onDismiss} aria-label={t('msg_cmd_dismiss')} sx={{ position: 'absolute', top: 6, right: 6, color: 'text.secondary' }}><CloseIcon fontSize="small" /></IconButton></Tooltip>
    {children}
  </Box>
}

function ErrorResponse ({ error }: { error: RunError }) {
  const { t } = useTranslation()
  const { key, values } = errorText(error)
  return <Typography variant="body2" role="alert">{t(key as 'msg_cmd_err_amount', values)}</Typography>
}

// ── /help ───────────────────────────────────────────────────────────────────

function HelpResponse ({ topic }: { topic?: string }) {
  const { t } = useTranslation()
  const help = helpSections(topic)
  const [open, setOpen] = useState<string>(help.one?.verb ?? '')
  const heading = (text: string) => <Typography variant="caption" color="text.secondary" fontWeight={700} component="h3" sx={{ display: 'block', mt: 1, mb: 0.25, textTransform: 'uppercase', letterSpacing: '0.04em', fontSize: 11 }}>{text}</Typography>
  const usage = (v: VerbInfo, muted?: boolean) => <Typography component="span" sx={{ fontFamily: MONO, fontSize: 12, color: muted ? 'text.secondary' : 'text.primary', overflowWrap: 'anywhere' }}>{v.usage}</Typography>
  const runnable = (v: VerbInfo) => {
    const expanded = open === v.verb
    return <Box key={v.verb}>
      <ButtonBase onClick={() => setOpen(expanded ? '' : v.verb)} aria-expanded={expanded} sx={{ width: '100%', justifyContent: 'flex-start', gap: 0.75, py: 0.5, borderRadius: 1, textAlign: 'left', '&.Mui-focusVisible': { outline: theme => `2px solid ${theme.tokens.focusRing}` } }}>
        {expanded ? <ChevronDownIcon aria-hidden sx={{ fontSize: 13, color: 'text.secondary' }} /> : <ChevronForwardIcon aria-hidden sx={{ fontSize: 13, color: 'text.secondary' }} />}
        <Box sx={{ minWidth: 0 }}>
          {usage(v)}
          <Typography variant="caption" color="text.secondary" component="p">{t(`msg_cmd_sum_${v.verb}` as 'msg_cmd_sum_pay')}</Typography>
        </Box>
      </ButtonBase>
      {expanded && <Typography variant="body2" sx={{ pl: 2.75, pb: 0.75, textWrap: 'pretty' }}>{t(`msg_cmd_desc_${v.verb}` as 'msg_cmd_desc_pay')}</Typography>}
    </Box>
  }
  if (help.one) {
    return <Box>
      {help.one.status === 'run' ? runnable(help.one) : <>
        {usage(help.one, true)}
        <Typography variant="body2" sx={{ mt: 0.5 }}>{help.one.status === 'declined' ? t('msg_cmd_err_declined', { verb: help.one.verb }) : t('msg_cmd_err_reserved', { verb: help.one.verb })}</Typography>
      </>}
    </Box>
  }
  return <Box>
    {heading(t('msg_cmd_works_here'))}
    {help.run.map(runnable)}
    {heading(t('msg_cmd_not_here'))}
    <Stack gap={0.25}>{help.declined.map(v => <Box key={v.verb}>{usage(v, true)}</Box>)}</Stack>
    {heading(t('msg_cmd_reserved'))}
    <Stack direction="row" gap={1.5} flexWrap="wrap">{help.reserved.map(v => <Box key={v.verb}>{usage(v, true)}</Box>)}</Stack>
  </Box>
}

// ── /whois ──────────────────────────────────────────────────────────────────

function WhoisResponse ({ person, at, messenger, me, nameOf, faceOf }: { person: string; at: number; messenger: Messenger; me: string; nameOf: (key: string) => string; faceOf: FaceOf }) {
  const { t, i18n } = useTranslation()
  const { contacts } = useContacts()
  const { managers, adminOriginator } = useContext(WalletContext)
  const wallet = managers.permissionsManager as WalletInterface | undefined
  const source = useNameKind()
  const card = usePersonCard()
  const now = useNow(30_000)
  const relative = useMemo(() => new Intl.RelativeTimeFormat(i18n.language, { numeric: 'auto', style: 'short' }), [i18n.language])
  // The certified name and who certified it, looked up now (a few seconds at most).
  const [found, setFound] = useState<{ name: string; certifier: string } | null | undefined>(undefined)
  useEffect(() => {
    let alive = true
    setFound(undefined)
    if (!wallet) { setFound(null); return }
    const timer = setTimeout(() => { if (alive) setFound(null) }, 4000)
    void new IdentityClient(wallet, undefined, adminOriginator).resolveByIdentityKey({ identityKey: person })
      .then(list => { if (alive) setFound(list?.[0]?.name ? { name: list[0].name, certifier: list[0].badgeLabel || '' } : null) }, () => { if (alive) setFound(null) })
      .finally(() => clearTimeout(timer))
    return () => { alive = false; clearTimeout(timer) }
  }, [person, wallet, adminOriginator])
  const contact = findContact(contacts, person)
  const devices = messenger.devicesOf(person).length
  const agent = isAgent(messenger, person, me)
  const chosen = messenger.chosenNameOf(person)
  return <Stack direction="row" gap={1.5} aria-busy={found === undefined || undefined}>
    <PersonAvatar person={person} me={me} size={44} faceOf={faceOf} />
    <Box sx={{ flex: 1, minWidth: 0 }}>
      <Stack direction="row" alignItems="center" gap={0.75}>
        <PersonLabel person={person} self={person === me} nameOf={nameOf} interactive variant="subtitle2" fontWeight={700} />
        {agent && <AgentTag />}
      </Stack>
      {found === undefined
        ? <Typography variant="caption" color="text.secondary" component="p" role="status">{t('msg_cmd_whois_looking')}</Typography>
        : found
          ? <Typography variant="caption" color="text.secondary" component="p">{found.certifier ? t('msg_cmd_whois_certified_by', { name: found.name, certifier: found.certifier }) : t('msg_cmd_whois_certified', { name: found.name })}</Typography>
          : source(person) !== 'contact' && !chosen && <Typography variant="caption" color="text.secondary" component="p">{t('msg_cmd_whois_no_name')}</Typography>}
      {chosen && <Typography variant="caption" color="text.secondary" component="p">{chosen} · <Box component="span" sx={{ fontStyle: 'italic' }}>{t('msg_name_chosen')}</Box></Typography>}
      <Stack direction="row" alignItems="center" gap={0.5} sx={{ mt: 0.75, userSelect: 'text' }}>
        <Typography variant="caption" sx={{ fontFamily: MONO, fontSize: 11, overflowWrap: 'anywhere', flex: 1, minWidth: 0 }}>{person}</Typography>
        <Tooltip title={t('msg_cmd_copy_identifier')}><IconButton size="small" aria-label={t('msg_cmd_copy_identifier')} onClick={() => void copyText(person, t)}><CopyOutlineIcon sx={{ fontSize: 15 }} /></IconButton></Tooltip>
      </Stack>
      <Typography variant="caption" color="text.secondary" component="p">
        {[contact ? t('msg_cmd_whois_is_contact') : t('msg_cmd_whois_not_contact'), devices > 0 ? t('msg_devices_count', { count: devices }) : '', (now - at < 60_000 ? t('msg_cmd_whois_checked_now') : t('msg_cmd_whois_checked', { time: ago(new Date(at).toISOString(), now, relative) }))].filter(Boolean).join(' · ')}
      </Typography>
      {!contact && person !== me && <Button size="small" startIcon={<PersonAddOutlineIcon fontSize="small" />} onClick={() => card?.name(person)} sx={{ mt: 1, borderRadius: 999, px: 1.5 }}>{t('msg_add_contact')}</Button>}
    </Box>
  </Stack>
}

// ── /standing ───────────────────────────────────────────────────────────────

function StandingResponse ({ messenger, me, nameOf, chat }: { messenger: Messenger; me: string; nameOf: (key: string) => string; chat: ChatSummary }) {
  const { t, i18n } = useTranslation()
  const { snapshot } = useMessages()
  const autoPay = readAutoPay(typeof localStorage === 'undefined' ? null : localStorage, me)
  const threshold = autoPayThreshold(autoPay)
  const sites = Object.entries(autoPay.sites).sort((a, b) => a[0].localeCompare(b[0]))
  const date = new Intl.DateTimeFormat(i18n.language, { day: 'numeric', month: 'short' })
  // Your requests still waiting, in this chat first, then others (from what's already loaded on
  // this device: nothing is loaded for it). Walked again only when a chat's messages change.
  const loaded = snapshot.chats.map(c => messenger.peekMessages(c.id))
  const changes = useChangeCount(loaded)
  const requests = useMemo(() => openRequests(loaded.flat()).sort((a, b) => Number(b.chat === chat.id) - Number(a.chat === chat.id)), [changes, chat.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const chatName = (id: string) => { const c = snapshot.chats.find(x => x.id === id); return c ? (c.kind === 'channel' ? `#${c.x?.name ?? c.name}` : c.name || c.others.map(nameOf).join(', ')) : '' }
  const nowIso = new Date().toISOString()
  const links = snapshot.chats.filter(c => c.kind === 'workspace').flatMap(w => (w.links ?? []).filter(l => l.by === me && !l.revoked && (!l.until || l.until > nowIso)).map(l => ({ ...l, workspace: w.x?.name ?? w.name ?? '' })))
  const heading = (text: string) => <Typography variant="caption" color="text.secondary" fontWeight={700} component="h3" sx={{ display: 'block', mt: 1, mb: 0.25, textTransform: 'uppercase', letterSpacing: '0.04em', fontSize: 11 }}>{text}</Typography>
  const line = (key: string, text: ReactNode) => <Typography key={key} variant="body2" component="li" sx={{ listStyle: 'none' }}>{text}</Typography>
  return <Box>
    {heading(t('msg_cmd_standing_apps'))}
    <Box component="ul" sx={{ m: 0, p: 0 }}>
      {line('all', threshold > 0 ? <>{t('msg_cmd_standing_any_app')} <AmountDisplay>{threshold}</AmountDisplay></> : t('msg_cmd_standing_always_ask'))}
      {sites.map(([site, sats]) => line(site, sats > 0 ? <>{site}: {t('msg_cmd_standing_up_to')} <AmountDisplay>{sats}</AmountDisplay></> : <>{site}: {t('msg_cmd_standing_site_asks')}</>))}
      {threshold > 0 && line('cap', <Box component="span" sx={{ color: 'text.secondary' }}>{t('msg_cmd_standing_cap')} <AmountDisplay>{AUTO_PAY_DAILY_CAP_SATS}</AmountDisplay></Box>)}
    </Box>
    {heading(t('msg_cmd_standing_requests'))}
    <Box component="ul" sx={{ m: 0, p: 0 }}>
      {requests.length ? requests.slice(0, 10).map(m => line(m.id, <><AmountDisplay>{m.request!.sats}</AmountDisplay> · {t('msg_cmd_standing_from', { name: nameOf(m.request!.to), chat: chatName(m.chat) })}</>)) : line('none', <Box component="span" sx={{ color: 'text.secondary' }}>{t('msg_cmd_standing_none_requests')}</Box>)}
    </Box>
    {heading(t('msg_cmd_standing_links'))}
    <Box component="ul" sx={{ m: 0, p: 0 }}>
      {links.length ? links.map(l => line(l.h, `${l.workspace} · ${l.until ? t('msg_ws_link_until', { date: formatWith(date, new Date(l.until)) }) : t('msg_ws_link_until_stopped')}`)) : line('none', <Box component="span" sx={{ color: 'text.secondary' }}>{t('msg_ws_no_links')}</Box>)}
    </Box>
    <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.25 }}>{t('msg_cmd_standing_no_more')}</Typography>
  </Box>
}

// ── /request, asked first ───────────────────────────────────────────────────

export function RequestConfirm ({ asking, nameOf, onAnswer }: { asking: { to: string; sats: number; memo?: string; fiat?: { currency: string; value: number } } | null; nameOf: (key: string) => string; onAnswer: (send: boolean) => void }) {
  const { t, i18n } = useTranslation()
  const [shown, setShown] = useState(asking)
  useEffect(() => { if (asking) setShown(asking) }, [asking])
  return <Dialog open={!!asking} onClose={() => onAnswer(false)} maxWidth="xs" fullWidth aria-labelledby="msg-request-title" aria-describedby="msg-request-body">
    <DialogTitle id="msg-request-title">{t('msg_cmd_request_title', { name: shown ? nameOf(shown.to) : '' })}</DialogTitle>
    <DialogContent>
      <Typography variant="h4" component="p" sx={{ fontVariantNumeric: 'tabular-nums' }}>{shown && <AmountDisplay>{shown.sats}</AmountDisplay>}</Typography>
      {shown?.fiat && <Typography variant="body2" color="text.secondary">{fiatLabel(shown.fiat, i18n.language)}</Typography>}
      {shown?.memo && <Typography variant="body2" sx={{ mt: 1 }}>{shown.memo}</Typography>}
      <DialogContentText id="msg-request-body" sx={{ mt: 1.5 }}>{t('msg_cmd_request_body')}</DialogContentText>
    </DialogContent>
    <DialogActions sx={{ px: 3, pb: 2.5, gap: 1 }}>
      <Button onClick={() => onAnswer(false)} sx={{ borderRadius: '14px', minHeight: 40, bgcolor: theme => theme.tokens.fillSecondary, color: 'text.primary' }}>{t('copy_cancel')}</Button>
      <Button autoFocus variant="contained" onClick={() => onAnswer(true)} sx={{ borderRadius: '14px', minHeight: 40 }}>{t('msg_cmd_request_send')}</Button>
    </DialogActions>
  </Dialog>
}
