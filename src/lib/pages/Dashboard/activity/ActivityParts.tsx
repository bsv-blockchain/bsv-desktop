/**
 * The pieces a row and the details sheet share: the face (a collectible's picture when the action
 * moved one) with its direction badge (with a small mark while an action is pending or after it
 * failed) and the amount (masked under "Hide balance").
 * Colour is never the only signal: the status is always written beside it.
 */
import { useContext, useEffect, useMemo, useState } from 'react'
import { Utils, type WalletAction } from '@bsv/sdk'
import { Box, useTheme, type SxProps, type Theme } from '@mui/material'
import { useTranslation } from 'react-i18next'
import AppTile from '../../../components/AppTile'
import Sigil from '../../../components/sigil/Sigil'
import { counterpartyHue, counterpartyOf, payerAddressOf, sigilPalette, sigilPointOf, type Counterparty } from '../../../components/sigil/sigilModel'
import { WalletContext } from '../../../WalletContext'
import { useContacts } from '../Contacts/useContacts'
import { contactLabel, findContact, sameRecipient, shortRecipient, type Contact } from '../Contacts/contactsModel'
import { readRecents, recentsStorageKey, subscribeRecents, type RecentRecipient } from '../Payments/recentRecipients'
import AmountDisplay from '../../../components/AmountDisplay'
import { SkeletonBlock } from '../../../components/Skeleton'
import { AlertCircleOutlineIcon, SwapHorizontalOutlineIcon, SyncOutlineIcon } from '../../../components/icons'
import { ArrowUpRightIcon, ArrowDownLeftIcon } from '../../../components/icons/moneyArrows'
import type { Chain } from '../../../utils/woc'
import { useNearScreen } from '../Collectibles/CollectibleImage'
import { usePicture } from '../Collectibles/collectiblesArt'
import { activityDirection, activityState } from './activityModel'
import { hasThumbnail, type ActionCollectible } from './activityCollectibles'

export function ActivityAvatar({ action, size = 40 }: { action: Pick<WalletAction, 'satoshis' | 'status'>; size?: number }) {
  const direction = activityDirection(action)
  const state = activityState(action.status)
  const icon = { fontSize: Math.round(size * 0.48) }
  const badge = Math.round(size * 0.45)
  return (
    <Box aria-hidden="true" sx={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      <Box sx={{
        width: size, height: size, borderRadius: '50%', display: 'grid', placeItems: 'center',
        bgcolor: 'background.default',
        color: theme => direction === 'in' && state !== 'failed' ? theme.tokens.successAmount : theme.palette.text.secondary,
      }}>
        {direction === 'neutral' ? <SwapHorizontalOutlineIcon sx={icon} /> : direction === 'in' ? <ArrowDownLeftIcon sx={icon} /> : <ArrowUpRightIcon sx={icon} />}
      </Box>
      {state !== 'confirmed' && (
        <Box sx={{
          position: 'absolute', right: -3, bottom: -3, width: badge, height: badge, borderRadius: '50%',
          display: 'grid', placeItems: 'center', bgcolor: 'background.paper',
          color: theme => state === 'failed' ? theme.tokens.error : theme.tokens.success,
        }}>
          {state === 'failed' ? <AlertCircleOutlineIcon sx={{ fontSize: badge - 2 }} /> : <SyncOutlineIcon sx={{ fontSize: badge - 4 }} />}
        </Box>
      )}
    </Box>
  )
}

/**
 * The amount: green with "+" coming in, plain going out, quiet with no sign when nothing moved,
 * struck through when it didn't go through. `masked`: "•••", named "Hidden" for screen readers.
 */
export function ActivityAmount({ action, masked, sx }: { action: Pick<WalletAction, 'satoshis' | 'status'>; masked: boolean; sx?: SxProps<Theme> }) {
  const { t } = useTranslation()
  const direction = activityDirection(action)
  const failed = activityState(action.status) === 'failed'
  return (
    <Box component="span" sx={[{
      whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums',
      fontWeight: direction === 'neutral' ? 400 : 600,
      textDecoration: failed && !masked ? 'line-through' : undefined,
      color: theme => failed || direction === 'neutral' ? theme.palette.text.secondary : direction === 'in' ? theme.tokens.successAmount : theme.palette.text.primary,
    }, ...(Array.isArray(sx) ? sx : [sx])]}>
      {masked
        ? <Box component="span" role="img" aria-label={t('home_balance_hidden')}>•••</Box>
        : <AmountDisplay showPlus={direction !== 'neutral'}>{action.satoshis}</AmountDisplay>}
    </Box>
  )
}

const bareDomain = (value = '') => value.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/\/+$/, '')

export interface ActionWho {
  counterparty: Counterparty | null
  /** a saved contact on the other side */
  contact?: Contact
  /** the app that made it, with its name and icon when it is a connected app */
  app?: { domain: string; name: string; icon?: string }
  /**
   * Who can be paid or saved, exactly: an identity key from the label, or an address as saved in
   * contacts or Pay again. (The wallet stores labels in lower case, which spoils a base58 address,
   * so an address known only from its label can't be paid again from here.)
   */
  payable?: { recipient: string; kind: 'identity' | 'address' }
  /** An address payment received before payers were recorded: who paid can be read from the transaction. */
  payerLookup?: boolean
}

/** Whether an address is exactly right (its checksum holds), not a lower-cased copy. */
const exactAddress = (value: string) => { try { Utils.fromBase58Check(value); return true } catch { return false } }

/** Who is on the other side of each action: a contact, an app, or only the transaction. */
export function useActionWho(): (action: Pick<WalletAction, 'labels' | 'txid'>) => ActionWho {
  const { contacts, identity } = useContacts()
  const { recentApps, chain } = useContext(WalletContext)
  const recentsKey = identity ? recentsStorageKey(identity, chain) : ''
  const [recents, setRecents] = useState<RecentRecipient[]>([])
  useEffect(() => { if (!recentsKey) return; setRecents(readRecents(recentsKey)); return subscribeRecents(key => { if (key === recentsKey) setRecents(readRecents(recentsKey)) }) }, [recentsKey])
  return useMemo(() => (action) => {
    const counterparty = counterpartyOf(action)
    if (counterparty?.kind === 'app') {
      const known = recentApps.find(app => bareDomain(app.domain) === counterparty.value)
      return { counterparty, app: { domain: counterparty.value, name: known?.name || counterparty.value, icon: known?.iconImageUrl } }
    }
    const contact = counterparty && counterparty.kind !== 'txid' ? findContact(contacts, counterparty.value) : undefined
    let payable: ActionWho['payable']
    if (counterparty?.kind === 'identityKey') payable = { recipient: counterparty.value, kind: 'identity' }
    else if (counterparty?.kind === 'address') {
      const exact = exactAddress(counterparty.value) ? counterparty.value : contact?.recipient ?? recents.find(row => sameRecipient(row.recipient, counterparty.value))?.recipient
      if (exact) payable = { recipient: exact, kind: 'address' }
    }
    const labels = action.labels ?? []
    const payerLookup = !payable && counterparty?.kind === 'txid' && labels.includes('legacy') && labels.includes('inbound')
    return { counterparty, contact, payable, ...(payerLookup ? { payerLookup } : {}) }
  }, [contacts, recentApps, recents])
}

/**
 * The direction circle on a face's corner (the row's old icon, now a badge): in, out or nothing
 * moved. While pending or after failing, it says that instead; the amount still shows the
 * direction. Decorative: the row and the sheet say all of this in words.
 */
export function FaceBadge({ action, size }: { action: Pick<WalletAction, 'satoshis' | 'status'>; size: number }) {
  const state = activityState(action.status)
  const direction = activityDirection(action)
  return (
    <Box aria-hidden="true" sx={{
      position: 'absolute', right: -4, bottom: -4, width: size, height: size, borderRadius: '50%', display: 'grid', placeItems: 'center',
      bgcolor: 'background.default', boxShadow: theme => `0 0 0 2px ${theme.palette.background.paper}`,
      color: theme => state === 'failed' ? theme.tokens.error : state === 'pending' ? theme.tokens.success : direction === 'in' ? theme.tokens.successAmount : theme.palette.text.secondary,
    }}>
      {state === 'failed' ? <AlertCircleOutlineIcon sx={{ fontSize: size - 4 }} />
        : state === 'pending' ? <SyncOutlineIcon sx={{ fontSize: size - 6 }} />
        : direction === 'neutral' ? <SwapHorizontalOutlineIcon sx={{ fontSize: size - 6 }} />
        : direction === 'in' ? <ArrowDownLeftIcon sx={{ fontSize: size - 6 }} /> : <ArrowUpRightIcon sx={{ fontSize: size - 6 }} />}
    </Box>
  )
}

/** The corner badge's size for a face: about half of it, never smaller than 18 or larger than 32. */
export const faceBadgeSize = (size: number) => Math.min(32, Math.max(18, Math.round(size * 0.48)))

/**
 * A row's face (after BitcoinSV Wallet's Face): a saved contact's photo, else the counterparty's
 * generative sigil in a round tile; an app's icon; or, when only the transaction is known, its
 * own sigil in a square tile (square so it never passes for a person). The direction circle sits on
 * its corner (in, out, nothing moved), or the pending or failed mark. Decorative: the row says
 * all of this in words.
 *
 * A collectible's picture (`collectible`, when it has an image to show) takes the face's place as
 * a rounded square, loaded as it nears the screen the way the Collectibles page loads it, a quiet
 * placeholder until then. Without a picture to show (text, other kinds) or when it won't load,
 * the usual face stays.
 */
export function TxFace({ action, who, size = 40, collectible, chain = 'main' }: { action: Pick<WalletAction, 'satoshis' | 'status'>; who: ActionWho; size?: number; collectible?: Pick<ActionCollectible, 'outpoint' | 'picture'> | null; chain?: Chain }) {
  const theme = useTheme()
  const badge = faceBadgeSize(size)
  const cp = who.counterparty
  const round = cp?.kind === 'identityKey' || cp?.kind === 'address'
  const palette = cp && cp.kind !== 'app' ? sigilPalette(counterpartyHue(cp), theme.palette.mode === 'dark') : null
  const ring = `0 0 0 1px ${theme.palette.mode === 'dark' ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.08)'}`
  const showable = hasThumbnail(collectible)
  const [anchor, near] = useNearScreen<HTMLDivElement>('300px', showable)
  const picture = usePicture(showable ? collectible : null, chain, near)
  const [broken, setBroken] = useState(false)
  useEffect(() => { setBroken(false) }, [picture.url])
  const thumbnail = showable && !broken && picture.status !== 'error' && picture.status !== 'none'
  const square = `${Math.round(size * 0.27)}px`
  let face
  if (thumbnail) face = <Box sx={{ width: size, height: size, borderRadius: square, overflow: 'hidden', bgcolor: theme.tokens.fillTertiary, boxShadow: ring }}>
      {picture.status === 'ready'
        ? <Box component="img" src={picture.url} alt="" draggable={false} onError={() => setBroken(true)} sx={{ display: 'block', width: '100%', height: '100%', objectFit: 'cover' }} />
        : <SkeletonBlock width={size} height={size} radius={0} />}
    </Box>
  else if (who.app) face = <AppTile name={who.app.name} icon={who.app.icon} domain={who.app.domain} size={size} />
  else if (who.contact?.avatarURL) face = <Box component="img" src={who.contact.avatarURL} alt="" sx={{ width: size, height: size, borderRadius: '50%', objectFit: 'cover', boxShadow: ring }} />
  else if (cp && palette) face = <Box sx={{ width: size, height: size, borderRadius: round ? '50%' : square, overflow: 'hidden', bgcolor: palette.background, boxShadow: ring }}>
      <Sigil point={sigilPointOf(cp)} size={size} foreground={palette.foreground} background={palette.background} />
    </Box>
  else face = null
  return (
    <Box ref={anchor} aria-hidden="true" sx={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      {face ?? <ActivityAvatar action={action} size={size} />}
      {face && <FaceBadge action={action} size={badge} />}
    </Box>
  )
}

/** The words for who, for the row's title or its second line. */
export function whoName(who: ActionWho): string {
  if (who.contact) return contactLabel(who.contact)
  if (who.app) return who.app.name
  const cp = who.counterparty
  return cp && (cp.kind === 'identityKey' || cp.kind === 'address') ? shortRecipient(cp.value) : ''
}

export type QuickAction = 'pay-again' | 'save-contact' | 'open-app' | 'manage-app' | 'check-again' | 'woc' | 'copy'

/**
 * The few things a row offers on hover, most useful first, at most three: pay someone again or
 * save them, open or manage an app, check a pending payment, see it on the explorer, copy its ID.
 */
export function quickActionsFor(action: Pick<WalletAction, 'satoshis' | 'status' | 'txid'>, who: ActionWho, explorer: boolean): QuickAction[] {
  const state = activityState(action.status)
  const direction = activityDirection(action)
  const woc: QuickAction[] = explorer && action.txid ? ['woc'] : []
  const copy: QuickAction[] = action.txid ? ['copy'] : []
  const save: QuickAction[] = canSaveContact(who) ? ['save-contact'] : []
  let list: QuickAction[]
  if (state === 'failed') list = copy
  else if (state === 'pending') list = ['check-again', ...woc, ...copy]
  else if (who.app) list = ['open-app', 'manage-app', ...copy]
  else if (direction === 'out' && who.payable) list = ['pay-again', ...(save.length ? save : woc), ...copy]
  else list = [...save, ...woc, ...copy]
  return list.slice(0, 3)
}

/** Whether "Add to contacts" applies: someone known and not saved yet, or a payer readable from the transaction. */
export const canSaveContact = (who: ActionWho) => (!!who.payable && !who.contact) || !!who.payerLookup

/**
 * Opens New contact filled in with the other side. For an address payment received before payers
 * were recorded, who paid is read from the transaction first. Resolves false when no one could be found.
 */
export async function saveContactFrom(action: Pick<WalletAction, 'txid'>, who: ActionWho, chain: string, go: (path: string) => void): Promise<boolean> {
  let recipient = who.payable?.recipient
  if (!recipient && who.payerLookup && action.txid) {
    try {
      const { default: getBeefForTxid } = await import('../../../utils/getBeefForTxid')
      const beef = await getBeefForTxid(action.txid, chain as any)
      recipient = payerAddressOf(beef.findAtomicTransaction(action.txid) ?? { inputs: [] }, chain) ?? undefined
    } catch { recipient = undefined }
  }
  if (!recipient) return false
  go(`/dashboard/contacts?add=${encodeURIComponent(recipient)}`)
  return true
}
