/**
 * Copy from phone, the desktop side (docs/copy-to-phone.md §3.2): this computer shows the code
 * (`d=push`) and listens, as for Copy to phone, but receives. The phone scans, the person checks
 * the matching code on the phone and taps Send there, this computer asks "Is this your wallet?",
 * then the phone sends the phrase, each profile's records and its settings.
 *
 * The records go straight into this computer's storage for each profile (one database per
 * identity, as when the wallet opens), with the toolbox's own `syncFromReader`. Nothing else is
 * kept here: the page opens the wallet from what this resolves with (the phrase, the profiles,
 * the bundle), as importing a phrase does. Every offered profile must be one the phrase derives.
 */
import { WalletStorageManager } from '@bsv/wallet-toolbox-client'
import { secp256k1Suite, webCryptoAead } from './suite'
import { acceptAsResponder, encodeInvite, makeInvite, QR_LIFETIME_MS, type CopyInvite, type CopyMessage, type DeviceInfo, type ProfileOffer } from './protocol'
import { CopyError, runReceiver, type CopyErrorCode, type CopySyncReader, type SenderResult } from './session'
import { joinOverLink, setPendingJoin, type JoinProgress, type LinkReply } from '../messaging/link'
import { deviceLabel } from '../messaging/deviceLabel'
import { connectionPipe, isActiveCopy, PLATFORM, takeOverCopy } from './desktopSender'
import { deriveMnemonicWallet } from '../../utils/mnemonicRecovery'
import { StorageElectronIPC } from '../../StorageElectronIPC'
import type { NoiseKeyPair } from './noise'
import { copyScreenProtection } from '../../utils/contentProtection'

export type CopyOffer = Extract<CopyMessage, { t: 'offer' }>
export type DesktopChain = 'main' | 'test' | 'ttn'

export interface ReceivedWallet {
  mnemonic: string
  chain: DesktopChain
  offer: CopyOffer
  /** the phone's settings bundle (`bsv-browser-local`), or null */
  bundle: unknown
  peer: DeviceInfo
  result: SenderResult
}

export type CopyFromPhoneState =
  | { phase: 'starting' }
  | { phase: 'showing', qr: string, expiresAt: number, protected: boolean }
  | { phase: 'code', code: string, peer: DeviceInfo }
  | { phase: 'confirm', offer: CopyOffer, peer: DeviceInfo }
  | { phase: 'copying', peer: DeviceInfo, profile: ProfileOffer, of: number, at: number, records: number, total?: number }
  /** joining the phone's chats (Messages), then bringing their history */
  | { phase: 'messages', peer: DeviceInfo, progress: JoinProgress }
  | { phase: 'received', wallet: ReceivedWallet }
  | { phase: 'error', code: CopyErrorCode | 'no-network' | 'no-bridge' | 'mismatch' | 'other-wallet' | 'other-network', detail?: string }

export interface CopyFromPhoneControl {
  /** "Is this your wallet?" */
  answer(yes: boolean): void
  cancel(): Promise<void>
}

const suite = secp256k1Suite(webCryptoAead)
const CHAINS: readonly string[] = ['main', 'test', 'ttn']

/** Every offered profile must be one this phrase derives, at its index (and the wallet's identity profile 0's). */
export function checkOffer (mnemonic: string, offer: CopyOffer): void {
  if (!CHAINS.includes(offer.chain)) throw new CopyError('version', 'network')
  const seen = new Set<number>()
  for (const p of offer.profiles) {
    if (!Number.isInteger(p.index) || p.index < 0 || p.index >= 100 || seen.has(p.index)) throw new CopyError('protocol', 'mismatch')
    seen.add(p.index)
    if (deriveMnemonicWallet(mnemonic, p.index).identityKey !== p.identityKey) throw new CopyError('protocol', 'mismatch')
  }
  if (deriveMnemonicWallet(mnemonic, 0).identityKey !== offer.identityKey) throw new CopyError('protocol', 'mismatch')
}

/** Pull one profile's records into this computer's storage for it. */
export async function syncIntoDesktop (identityKey: string, chain: DesktopChain, reader: CopySyncReader): Promise<{ inserts: number, updates: number }> {
  const storage = new StorageElectronIPC(identityKey, chain)
  await storage.makeAvailable()
  const manager = new WalletStorageManager(identityKey, storage as any)
  await manager.makeAvailable()
  const { inserts, updates } = await manager.syncFromReader(identityKey, reader as any)
  return { inserts, updates }
}

export interface CopyFromPhoneOptions {
  onState(state: CopyFromPhoneState): void
  /**
   * Copy again into the wallet already open here: only the same wallet (its identity) on the same
   * network is taken; anything else is refused before the phone sends a thing.
   */
  expect?: { identityKey: string, chain: string }
}

export async function startCopyFromPhone (opts: CopyFromPhoneOptions): Promise<CopyFromPhoneControl> {
  await takeOverCopy(null)
  const api = window.electronAPI?.walletCopy
  let answerYes: ((yes: boolean) => void) | null = null
  let finished = false
  let rotate: ReturnType<typeof setTimeout> | null = null
  const unsubscribes: Array<() => void> = []
  const pipes = new Map<number, ReturnType<typeof connectionPipe>>()
  let current: { invite: CopyInvite, staticKeyPair: NoiseKeyPair } | null = null
  let busy = false

  const finish = async (state?: CopyFromPhoneState) => {
    if (finished) return
    finished = true
    if (rotate) clearTimeout(rotate)
    unsubscribes.forEach(u => u())
    for (const p of pipes.values()) p.end()
    await api?.stop().catch(() => {})
    await copyScreenProtection(false)
    if (state) opts.onState(state)
  }

  if (!api || !window.electronAPI?.storage) {
    opts.onState({ phase: 'error', code: 'no-bridge' })
    return { answer: () => {}, cancel: async () => {} }
  }

  const me: DeviceInfo = { name: await api.deviceName(), platform: PLATFORM }
  // The code here carries no secret (the phone sends, and only after its person approves), but
  // a screen recording of it could let someone nearby race the real phone: keep it out of them.
  const isProtected = await copyScreenProtection(true, () => api.protect(true))

  const showFreshCode = async () => {
    if (finished || busy) return
    current = makeInvite(suite, 'push', me.name)
    const started = await api.start(current.invite.instance)
    if (!started.ok) { await finish({ phase: 'error', code: 'error' in started && started.error === 'no-network' ? 'no-network' : 'internal' }); return }
    opts.onState({ phase: 'showing', qr: encodeInvite(current.invite), expiresAt: current.invite.expiresAt * 1000, protected: isProtected })
    rotate = setTimeout(() => { void showFreshCode() }, QR_LIFETIME_MS - 2000)
  }

  const handle = async (conn: number, pipe: ReturnType<typeof connectionPipe>) => {
    if (!current || busy) { await api.reject(conn); return }
    const { invite, staticKeyPair } = current
    let channel
    try {
      channel = await acceptAsResponder(suite, pipe, invite, staticKeyPair, me)
    } catch (error) {
      console.warn('[walletCopy] handshake refused:', (error as Error)?.message)
      await api.reject(conn)
      return
    }
    busy = true
    if (rotate) clearTimeout(rotate)
    await api.accepted(conn)
    await copyScreenProtection(false)
    const peer = channel.peer
    let mnemonic = ''
    let chain: DesktopChain = 'main'
    let offered: CopyOffer | null = null
    let bundle: unknown = null
    /** why this computer said no (shown instead of "you said it isn't yours") */
    let refusal: Extract<CopyFromPhoneState, { phase: 'error' }> | null = null
    let copying: Extract<CopyFromPhoneState, { phase: 'copying' }> | null = null
    try {
      const result = await runReceiver(channel, {
        showCode: code => opts.onState({ phase: 'code', code, peer }),
        confirmWallet: async offer => {
          offered = offer
          if (opts.expect && offer.identityKey !== opts.expect.identityKey) { refusal = { phase: 'error', code: 'other-wallet' }; return false }
          if (opts.expect && offer.chain !== opts.expect.chain) { refusal = { phase: 'error', code: 'other-network', detail: offer.chain }; return false }
          opts.onState({ phase: 'confirm', offer, peer })
          return await new Promise<boolean>(resolve => { answerYes = resolve })
        },
        createWallet: async (phrase, offer) => {
          checkOffer(phrase, offer)
          mnemonic = phrase.trim()
          chain = offer.chain as DesktopChain
        },
        syncProfile: async (profile, reader) => {
          const list = offered?.profiles ?? []
          copying = { phase: 'copying', peer, profile, of: list.length, at: list.findIndex(p => p.index === profile.index) + 1, records: 0 }
          opts.onState(copying)
          try {
            return await syncIntoDesktop(profile.identityKey, chain, reader)
          } catch (error) {
            if (error instanceof CopyError) throw error
            console.warn('[walletCopy] sync failed:', (error as Error)?.message)
            throw new CopyError('storage', (error as Error)?.message)
          }
        },
        applyLocal: async b => { bundle = b },
        joinMessages: async (offer, talk) => {
          const w = offer.messages?.w
          if (!w || !offer.profiles.some(p => p.identityKey === w)) return
          const progress: JoinProgress = { stage: 'joining', chats: offer.messages?.chats ?? 0, joined: 0, parts: 0, got: 0 }
          opts.onState({ phase: 'messages', peer, progress })
          const join = await joinOverLink({ w, label: deviceLabel(), talk: request => talk(request) as Promise<LinkReply>, onProgress: p => opts.onState({ phase: 'messages', peer, progress: p }) })
          setPendingJoin(join)
        },
        onStage: (stage, detail) => {
          if (stage !== 'copying' || !copying || detail?.profile !== copying.profile.index) return
          copying = { ...copying, records: detail.records ?? copying.records, total: detail.total ?? copying.total }
          opts.onState(copying)
        },
      })
      channel.close()
      await finish({ phase: 'received', wallet: { mnemonic, chain, offer: offered!, bundle, peer, result } })
    } catch (error) {
      channel.close()
      const code = (error as { code?: unknown })?.code
      const message = (error as Error)?.message
      await finish(refusal ?? { phase: 'error', code: message === 'mismatch' ? 'mismatch' : typeof code === 'string' ? code as CopyErrorCode : 'internal' })
    } finally {
      mnemonic = ''
    }
  }

  unsubscribes.push(api.on('connection', ({ conn }: { conn: number }) => {
    const pipe = connectionPipe(api, conn)
    pipes.set(conn, pipe)
    void handle(conn, pipe)
  }))
  unsubscribes.push(api.on('frame', ({ conn, data }: { conn: number, data: Uint8Array }) => pipes.get(conn)?.push(data)))
  unsubscribes.push(api.on('closed', ({ conn }: { conn: number }) => { pipes.get(conn)?.end(); pipes.delete(conn) }))
  unsubscribes.push(api.on('window-closed', () => { if (!busy) void showFreshCode() }))
  const onUnload = () => { void finish() }
  window.addEventListener('beforeunload', onUnload)
  unsubscribes.push(() => window.removeEventListener('beforeunload', onUnload))

  const control: CopyFromPhoneControl = {
    answer (yes) { const resolve = answerYes; answerYes = null; resolve?.(yes) },
    async cancel () { answerYes?.(false); await finish(); if (isActiveCopy(control)) await takeOverCopy(null) },
  }
  await takeOverCopy(control)
  opts.onState({ phase: 'starting' })
  await showFreshCode()
  return control
}
