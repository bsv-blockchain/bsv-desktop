/**
 * "Until I lock": approvals kept in memory only. The wallet stores nothing for them (each one is
 * an ephemeral grant); while the wallet stays unlocked, the same request from the same app is
 * answered with another ephemeral grant instead of a prompt (requestGate.ts).
 *
 * Forgotten when the wallet locks (the lock request and the vault's `vault-locked`, the events
 * reauth.ts clears on), when the window reloads (locking reloads it), and per profile: each key
 * starts with the profile's identity key.
 *
 * A request is matched as the toolbox matches its own grants (buildRequestKey): the app's host,
 * and for a protocol its level, name, counterparty and privileged flag; for a basket its name;
 * for a certificate its type, verifier, fields and privileged flag.
 */
import { blockHost } from './blockedApps'
import { LOCK_WALLET_EVENT } from '../shell/autoLock'

export type SessionKind = 'protocol' | 'basket' | 'certificate'

/** The events that mean the wallet locked (as REAUTH_CLEAR_EVENTS). */
export const SESSION_CLEAR_EVENTS = [LOCK_WALLET_EVENT, 'vault-locked'] as const

/** Requests remembered between being queued and being answered; the oldest go past this. */
const MAX_PENDING = 500

/** The request as the permission callback receives it. */
export interface SessionRequest {
  originator?: string
  privileged?: boolean
  protocolID?: [number, string] | unknown
  counterparty?: string
  basket?: string
  certificate?: { certType?: string; verifier?: string; fields?: unknown }
}

/** The key a request is remembered under, or null when it can't be matched safely. */
export function sessionKey (kind: SessionKind, request: SessionRequest, scope: string): string | null {
  const host = blockHost(request?.originator)
  if (!host || !scope) return null
  const privileged = !!request.privileged
  switch (kind) {
    case 'protocol': {
      const id = request.protocolID
      if (!Array.isArray(id) || typeof id[1] !== 'string') return null
      // Level 1 protocols are not tied to a counterparty (the toolbox drops it too).
      const counterparty = id[0] === 1 ? '' : String(request.counterparty ?? '')
      return JSON.stringify([scope, 'protocol', host, privileged, id[0], id[1], counterparty])
    }
    case 'basket':
      return typeof request.basket === 'string' && request.basket ? JSON.stringify([scope, 'basket', host, request.basket]) : null
    case 'certificate': {
      const c = request.certificate
      if (!c?.certType) return null
      const fields = Array.isArray(c.fields) ? c.fields.map(String) : Object.keys((c.fields as object) || {})
      return JSON.stringify([scope, 'certificate', host, privileged, c.certType, c.verifier ?? '', [...fields].sort()])
    }
  }
  return null
}

/**
 * The keys of a grouped request's items, so an "Until I lock" group approval also answers the
 * same items asked one at a time. Counterparties as the toolbox reads a grouped protocol item:
 * none at level 1, else the one given or "self".
 */
export function groupSessionKeys (granted: {
  protocolPermissions?: Array<{ protocolID: [number, string]; counterparty?: string }>
  basketAccess?: Array<{ basket: string }>
  certificateAccess?: Array<{ type: string; verifierPublicKey?: string; fields?: unknown }>
} | null | undefined, originator: string | undefined, scope: string): string[] {
  const keys = [
    ...(granted?.protocolPermissions ?? []).map(p => sessionKey('protocol', { originator, protocolID: p.protocolID, counterparty: p.protocolID?.[0] === 1 ? '' : (p.counterparty ?? 'self') }, scope)),
    ...(granted?.basketAccess ?? []).map(b => sessionKey('basket', { originator, basket: b.basket }, scope)),
    ...(granted?.certificateAccess ?? []).map(c => sessionKey('certificate', { originator, certificate: { certType: c.type, verifier: c.verifierPublicKey, fields: c.fields } }, scope)),
  ]
  return keys.filter((key): key is string => !!key)
}

/** One remembered approval, for the list on the app's access page. */
export type SessionEntry =
  | { kind: 'protocol'; level: number; name: string; counterparty: string }
  | { kind: 'basket'; name: string }
  | { kind: 'certificate'; name: string }

function entryOf (key: string, host: string, scope: string): SessionEntry | null {
  try {
    const parts = JSON.parse(key)
    if (!Array.isArray(parts) || parts[0] !== scope || parts[2] !== host) return null
    if (parts[1] === 'protocol') return { kind: 'protocol', level: Number(parts[4]), name: String(parts[5]), counterparty: String(parts[6] ?? '') }
    if (parts[1] === 'basket') return { kind: 'basket', name: String(parts[3]) }
    if (parts[1] === 'certificate') return { kind: 'certificate', name: String(parts[4]) }
  } catch { /* not ours */ }
  return null
}

export function createSessionGrants () {
  const pending = new Map<string, string>()
  const granted = new Set<string>()
  /** lasting approvals ("For 30 days", "Always") on their way to being saved: key and expiry */
  const lasting = new Map<string, { key: string, expiry: number }>()
  const listeners = new Set<() => void>()
  const changed = () => listeners.forEach(listener => { try { listener() } catch { /* a listener's own problem */ } })
  return {
    /** A lasting approval is being saved as a token: keep its key, in case saving fails (deviceGrants.ts). */
    holdLasting (requestID: string, expiry: number) {
      const key = pending.get(requestID)
      pending.delete(requestID)
      if (key) lasting.set(requestID, { key, expiry })
      if (lasting.size > MAX_PENDING) lasting.delete(lasting.keys().next().value as string)
    },
    /** The token's save finished: hand back what was held (to keep on this computer if it failed). */
    takeLasting (requestID: string | undefined): { key: string, expiry: number } | undefined {
      if (!requestID) return undefined
      const held = lasting.get(requestID)
      lasting.delete(requestID)
      return held
    },
    /** Remembers keys directly: the items of a grouped request approved "Until I lock". */
    add (keys: Array<string | null>) {
      let added = false
      for (const key of keys) if (key && !granted.has(key)) { granted.add(key); added = true }
      if (added) changed()
    },
    /** Whether every key is remembered (a grouped request answered again without a prompt). */
    hasAll (keys: Array<string | null>): boolean {
      return keys.length > 0 && keys.every(key => !!key && granted.has(key))
    },
    /** One app's remembered approvals on this profile (`host` as blockHost gives it). */
    entries (host: string, scope: string): SessionEntry[] {
      const out: SessionEntry[] = []
      for (const key of granted) { const entry = entryOf(key, host, scope); if (entry) out.push(entry) }
      return out
    },
    /** Forgets one app's approvals on this profile. Returns how many there were. */
    forgetApp (host: string, scope: string): number {
      let removed = 0
      for (const key of [...granted]) if (entryOf(key, host, scope)) { granted.delete(key); removed++ }
      if (removed) changed()
      return removed
    },
    subscribe (listener: () => void): () => void {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    /** A request was queued for a prompt: keep its key, in case it is approved "Until I lock". */
    note (requestID: string, key: string | null) {
      if (!requestID || !key) return
      pending.delete(requestID)
      pending.set(requestID, key)
      if (pending.size > MAX_PENDING) pending.delete(pending.keys().next().value as string)
    },
    /** The request was approved "Until I lock": answer the same request silently from now on. */
    remember (requestID: string): boolean {
      const key = pending.get(requestID)
      pending.delete(requestID)
      if (!key) return false
      granted.add(key)
      changed()
      return true
    },
    /** The request was answered another way. */
    forget (requestID: string) { pending.delete(requestID) },
    has (key: string | null): boolean { return !!key && granted.has(key) },
    clear () { const had = granted.size > 0; granted.clear(); pending.clear(); lasting.clear(); if (had) changed() },
    get size () { return granted.size },
  }
}

export type SessionGrants = ReturnType<typeof createSessionGrants>

/** The app's one memory of "Until I lock" approvals. */
export const sessionGrants = createSessionGrants()

/** Forgets every "Until I lock" approval whenever the wallet locks. Returns the unsubscribe. */
export function clearSessionGrantsOnLock (target: Pick<Window, 'addEventListener' | 'removeEventListener'>, memory: SessionGrants = sessionGrants): () => void {
  const clear = () => memory.clear()
  for (const name of SESSION_CLEAR_EVENTS) target.addEventListener(name, clear)
  return () => { for (const name of SESSION_CLEAR_EVENTS) target.removeEventListener(name, clear) }
}

let installed = false
/** Installed once, as soon as the wallet provider mounts (the app has one window). */
export function ensureSessionGrantClearing (): void {
  if (installed || typeof window === 'undefined') return
  installed = true
  clearSessionGrantsOnLock(window)
}
