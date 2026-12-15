/**
 * Copy to phone, the desktop side (docs/copy-to-phone.md §3.1): shows a fresh QR every minute,
 * listens on the local network through the Electron pipe (electron/walletCopy/listener.ts), runs
 * the handshake on whoever connects, drops anyone without this QR, and drives the sender.
 *
 * The page gets a stream of states to draw and two calls back: the person's answer to "Does your
 * phone show 4719?" and Cancel. Nothing secret is read until the phone has passed the
 * handshake, the person has approved the code, and the phone has said "this is my wallet".
 */
import { secp256k1Suite, webCryptoAead } from './suite'
import { acceptAsResponder, encodeInvite, makeInvite, QR_LIFETIME_MS, type CopyInvite, type DeviceInfo, type FramePipe, type ProfileOffer } from './protocol'
import { CopyError, runSender, type CopyErrorCode, type SenderResult } from './session'
import { getMessenger } from '../messaging/messagingStore'
import { COPY_PAGE_ITEMS } from './copyFile'
import type { NoiseKeyPair } from './noise'
import { copyScreenProtection } from '../../utils/contentProtection'

export type CopyToPhoneState =
  | { phase: 'starting' }
  | { phase: 'showing', qr: string, expiresAt: number, protected: boolean }
  | { phase: 'approve', code: string, peer: DeviceInfo }
  | { phase: 'confirming', peer: DeviceInfo }
  | { phase: 'copying', peer: DeviceInfo, profile?: number, chunks: number, records: number, total?: number }
  /** the other device is joining this profile's chats (Messages) */
  | { phase: 'messages', peer: DeviceInfo, chats: number }
  | { phase: 'done', peer: DeviceInfo, result: SenderResult }
  | { phase: 'error', code: CopyErrorCode | 'no-network' | 'no-bridge' | 'window-closed' }

export interface CopyToPhoneOptions {
  identityKey: string
  chain: 'main' | 'test' | 'ttn' | 'tstn'
  /** the chosen profiles (settings are read here, from each one's storage) */
  profiles: Array<Omit<ProfileOffer, 'settings'>>
  includes: string[]
  getMnemonic(): string | null
  /** the settings-and-notes to carry, per profile index */
  localBundle(): unknown
  onState(state: CopyToPhoneState): void
}

export interface CopyToPhoneControl {
  /** the person's answer to the matching code */
  answer(match: boolean): void
  cancel(): Promise<void>
}

const suite = secp256k1Suite(webCryptoAead)
export const PLATFORM = typeof navigator !== 'undefined' && /Win/i.test(navigator.platform) ? 'windows' : typeof navigator !== 'undefined' && /Linux/i.test(navigator.platform) ? 'linux' : 'macos'

/** One TCP connection, as a FramePipe fed by the Electron events. */
export function connectionPipe (api: NonNullable<Window['electronAPI']['walletCopy']>, conn: number): FramePipe & { push(frame: Uint8Array): void, end(): void } {
  const queue: Uint8Array[] = []
  const waiters: Array<{ resolve: (f: Uint8Array) => void, reject: (e: Error) => void }> = []
  let closed = false
  return {
    push (frame) { const w = waiters.shift(); if (w) w.resolve(frame); else queue.push(frame) },
    end () { closed = true; for (const w of waiters.splice(0)) w.reject(new Error('closed')) },
    async send (frame) { if (!(await api.send(conn, frame))) throw new Error('send failed') },
    next: async () => {
      const f = queue.shift()
      if (f) return f
      if (closed) throw new Error('closed')
      return await new Promise((resolve, reject) => waiters.push({ resolve, reject }))
    },
    close () { closed = true },
  }
}

/** The session that owns the listener: starting another one ends it first (one copy at a time). */
let active: { cancel(): Promise<void> } | null = null

/** End whichever copy (to or from a phone) is running, and make `next` the one running. */
export async function takeOverCopy (next: { cancel(): Promise<void> } | null): Promise<void> {
  const previous = active
  active = next
  if (previous && previous !== next) await previous.cancel()
}
export const isActiveCopy = (control: { cancel(): Promise<void> }): boolean => active === control

export async function startCopyToPhone (opts: CopyToPhoneOptions): Promise<CopyToPhoneControl> {
  await takeOverCopy(null)
  const api = window.electronAPI?.walletCopy
  const storage = window.electronAPI?.storage
  let answerMatch: ((match: boolean) => void) | null = null
  let finished = false
  let rotate: ReturnType<typeof setTimeout> | null = null
  const unsubscribes: Array<() => void> = []
  const pipes = new Map<number, ReturnType<typeof connectionPipe>>()
  let current: { invite: CopyInvite, staticKeyPair: NoiseKeyPair } | null = null
  let busy = false

  const finish = async (state?: CopyToPhoneState) => {
    if (finished) return
    finished = true
    if (rotate) clearTimeout(rotate)
    unsubscribes.forEach(u => u())
    for (const p of pipes.values()) p.end()
    await api?.stop().catch(() => {})
    await copyScreenProtection(false)
    if (state) opts.onState(state)
  }

  if (!api || !storage) {
    opts.onState({ phase: 'error', code: 'no-bridge' })
    return { answer: () => {}, cancel: async () => {} }
  }

  const me: DeviceInfo = { name: await api.deviceName(), platform: PLATFORM }
  const isProtected = await copyScreenProtection(true, () => api.protect(true))

  /** a new QR (and a new listener under its instance name) every minute until a phone connects */
  const showFreshCode = async () => {
    if (finished || busy) return
    current = makeInvite(suite, 'pull', me.name)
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
      // not this QR (or not a copy at all): drop it and keep waiting for the real phone
      console.warn('[walletCopy] handshake refused:', (error as Error)?.message)
      await api.reject(conn)
      return
    }
    busy = true
    if (rotate) clearTimeout(rotate)
    await api.accepted(conn)
    const peer = channel.peer
    const counted = new Set<number>()
    let messagesChats = 0
    try {
      const result = await runSender(channel, {
        approve: async code => {
          opts.onState({ phase: 'approve', code, peer })
          return await new Promise<boolean>(resolve => { answerMatch = resolve })
        },
        offer: async () => {
          opts.onState({ phase: 'confirming', peer })
          const profiles: ProfileOffer[] = []
          for (const p of opts.profiles) {
            const made = await storage.makeAvailable(p.identityKey, opts.chain)
            if (!made.success || !made.settings) throw new CopyError('storage', made.error)
            profiles.push({ ...p, settings: made.settings })
          }
          // Messages open for one of these profiles: its chats can come along.
          const messenger = getMessenger()
          const me = messenger?.getSnapshot()
          const messages = me?.status === 'ready' && me.me && profiles.some(p => p.identityKey === me.me!.w) ? { w: me.me.w, chats: me.chats.length } : undefined
          messagesChats = messages?.chats ?? 0
          return { identityKey: opts.identityKey, chain: opts.chain, profiles, includes: opts.includes, ...(messages ? { messages } : {}) }
        },
        mnemonic: async () => {
          const phrase = opts.getMnemonic()?.trim()
          if (!phrase) throw new CopyError('wallet-type')
          return phrase
        },
        syncChunk: async (profile, args) => {
          // the first page of each profile also counts what's coming, for the progress bar
          const first = !counted.has(profile.index)
          counted.add(profile.index)
          // big pages: the toolbox pages by offset, so fewer, larger pages read a big wallet ~2× faster
          // (its 10 MB size cap still bounds each one)
          const page = { ...(args as { maxItems?: number }), maxItems: Math.max((args as { maxItems?: number })?.maxItems ?? 0, COPY_PAGE_ITEMS) }
          const reply = await storage.callMethod(profile.identityKey, opts.chain, 'getSyncChunk', [first ? { ...page, includeTotals: true } : page])
          if (!reply.success) throw new CopyError('storage', reply.error)
          return reply.result
        },
        localBundle: async () => opts.localBundle(),
        linkMessages: w => getMessenger()?.linkHost(w) ?? null,
        onStage: (stage, detail) => {
          if (stage === 'messages') { opts.onState({ phase: 'messages', peer, chats: messagesChats }); return }
          if (stage === 'sending') opts.onState({ phase: 'copying', peer, profile: detail?.profile, chunks: detail?.chunks ?? 0, records: detail?.records ?? 0, total: detail?.total })
        },
      })
      channel.close()
      await finish({ phase: 'done', peer, result })
    } catch (error) {
      channel.close()
      await finish({ phase: 'error', code: error instanceof CopyError ? error.code : 'internal' })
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

  // the listener never outlives the page
  const onUnload = () => { void finish() }
  window.addEventListener('beforeunload', onUnload)
  unsubscribes.push(() => window.removeEventListener('beforeunload', onUnload))

  const control: CopyToPhoneControl = {
    answer (match) { const resolve = answerMatch; answerMatch = null; resolve?.(match) },
    async cancel () { answerMatch?.(false); await finish(); if (isActiveCopy(control)) active = null },
  }
  active = control
  opts.onState({ phase: 'starting' })
  await showFreshCode()
  return control
}
