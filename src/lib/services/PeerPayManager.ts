/**
 * PeerPayManager — owns PeerPay client lifecycle and anointment state.
 *
 * Extracted from WalletContext to eliminate duplicate PeerPayClient creation:
 *  - Was created in Effect 11 (wallet manager init) AND Effect 13 (active profile set)
 *  - createClient() now has an idempotency guard: if (this._client) return
 *
 * React integration: subscribe to 'clientChanged' and 'anointmentChanged' events.
 */

import { PeerPayClient, AdvertisementToken } from '@bsv/message-box-client'
import { bindPaymentInbox } from './peerPayNotice'
import { EventEmittable } from './EventEmittable'

/**
 * Relaying a receipt must never buy a second service. MessageBoxClient owns
 * this AuthFetch and omits its HTTP 402 policy. Restrict just this instance,
 * including authenticated retries and WebSocket fallback to HTTP. Explicit
 * wallet actions (e.g. anointing a host) keep their own approval flow.
 */
export function requireUnpaidRelayTransport(client: Pick<PeerPayClient, 'authFetch'>): void {
  const transport = client.authFetch
  const fetch = transport.fetch.bind(transport)
  transport.fetch = (url, options) => fetch(url, {
    ...options, allowPayments: false, requireMutualAuth: true
  })
}

export type PeerPaySnapshot = {
  peerPayClient: PeerPayClient | null
  isHostAnointed: boolean
  anointedHosts: AdvertisementToken[]
  anointmentLoading: boolean
}

/** Closes a client's websocket, without waiting and without failing (it is being dropped). */
function disconnect(client: PeerPayClient | null) {
  if (!client || typeof client.disconnectWebSocket !== 'function') return
  try { void client.disconnectWebSocket().catch(error => console.warn('[PeerPayManager] Could not disconnect the old client:', error)) } catch (error) { console.warn('[PeerPayManager] Could not disconnect the old client:', error) }
}

type PeerPayEvents = {
  /** Emitted when client or anointment state changes. React subscribes to re-render. */
  changed: PeerPaySnapshot
}

export class PeerPayManager extends EventEmittable<PeerPayEvents> {
  private _client: PeerPayClient | null = null
  private _host = ''
  private _lookup = 0
  private _submitted = false
  private _isHostAnointed = false
  private _anointedHosts: AdvertisementToken[] = []
  private _anointmentLoading = false

  getSnapshot(): PeerPaySnapshot {
    return {
      peerPayClient: this._client,
      isHostAnointed: this._isHostAnointed,
      anointedHosts: this._anointedHosts,
      anointmentLoading: this._anointmentLoading,
    }
  }

  /**
   * Creates PeerPayClient for the given messageBoxUrl.
   * Idempotent: if a client for the same host already exists, returns immediately.
   * Replaces duplicate creation in Effect 11 and Effect 13 of WalletContext.
   */
  async createClient(
    walletForPeerPay: any,
    messageBoxUrl: string,
    adminOriginator: string
  ): Promise<void> {
    if (!walletForPeerPay || !messageBoxUrl) return

    // Idempotency guard — eliminates the duplicate creation race
    if (this._client) return

    try {
      console.log('[PeerPayManager] Creating PeerPayClient...')
      const client = new PeerPayClient({
        walletClient: walletForPeerPay,
        messageBoxHost: messageBoxUrl,
        enableLogging: true,
        originator: adminOriginator,
      })

      requireUnpaidRelayTransport(client)
      bindPaymentInbox(client, messageBoxUrl)
      this._host = messageBoxUrl.replace(/\/+$/, '')

      // Don't anoint here: it creates a transaction and needs spending
      // authorization. The user anoints explicitly via anointCurrentHost().
      this._client = client
      this._emitChanged()

      // Check anointment status (read-only, no transaction)
      await this._checkAnointmentStatus(messageBoxUrl)
    } catch (error: any) {
      console.error('[PeerPayManager] Failed to create PeerPayClient:', error)
    }
  }

  /**
   * Creates a new client for a different URL, replacing any existing client.
   * Used when the user changes the message box URL in settings.
   */
  async replaceClient(
    walletForPeerPay: any,
    messageBoxUrl: string,
    adminOriginator: string
  ): Promise<void> {
    disconnect(this._client) // its live rooms and handlers would otherwise stay open (review minor 11)
    this.reset()
    await this.createClient(walletForPeerPay, messageBoxUrl, adminOriginator)
  }

  /** Explicitly anoint the current host (requires user authorization via spending permission). */
  async anointCurrentHost(messageBoxUrl: string): Promise<void> {
    const client = this._client
    const host = messageBoxUrl.replace(/\/+$/, '')
    if (!client || host !== this._host) throw new Error('The receiving service changed. Refresh before continuing.')
    if (this._anointmentLoading) throw new Error('Already checking your receiving service.')
    this._anointmentLoading = true
    this._emitChanged()
    try {
      // Recheck an earlier submission without buying another advertisement.
      if (!this._submitted && !this._isHostAnointed) {
        await client.init(host)
        if (client !== this._client) throw new Error('The active wallet changed.')
        await client.anointHost(host)
        if (client !== this._client) throw new Error('The active wallet changed.')
        this._submitted = true
      }
      await this._checkAnointmentStatus(host)
      if (client !== this._client || !this._isHostAnointed) {
        throw new Error('We couldn’t verify your receiving service yet. Share your payment link for now.')
      }
    } finally {
      if (client === this._client) {
        this._anointmentLoading = false
        this._emitChanged()
      }
    }
  }

  /** Revoke an existing host anointment. */
  async revokeHostAnointment(token: AdvertisementToken, messageBoxUrl: string): Promise<void> {
    if (!this._client) throw new Error('PeerPay client not initialized')

    this._anointmentLoading = true
    this._emitChanged()
    try {
      await this._client.revokeHostAdvertisement(token)
      this._submitted = false
      await this._checkAnointmentStatus(messageBoxUrl)
    } finally {
      this._anointmentLoading = false
      this._emitChanged()
    }
  }

  /** Query current anointment status (read-only). */
  async checkAnointmentStatus(messageBoxUrl: string): Promise<void> {
    if (!this._client || !messageBoxUrl) {
      this._isHostAnointed = false
      this._anointedHosts = []
      this._emitChanged()
      return
    }
    await this._checkAnointmentStatus(messageBoxUrl)
  }

  /** Revoke all existing anointments then clear the client. */
  async destroyClient(messageBoxUrl: string): Promise<void> {
    if (this._client && this._anointedHosts.length > 0) {
      for (const token of this._anointedHosts) {
        try {
          await this._client.revokeHostAdvertisement(token)
        } catch (revokeError) {
          console.warn('[PeerPayManager] Failed to revoke anointment:', revokeError)
        }
      }
    }
    disconnect(this._client)
    this.reset()
  }

  /** Reset all state without revoking (used on logout). */
  async suspendClient(): Promise<void> {
    try { await this._client?.disconnectWebSocket() }
    finally { this.reset() }
  }

  /** Reset all state without revoking (used on logout). */
  reset() {
    this._host = ''
    this._submitted = false
    this._lookup++
    this._client = null
    this._isHostAnointed = false
    this._anointedHosts = []
    this._anointmentLoading = false
    this._emitChanged()
  }

  // ------------------------------------------------------------------
  // Private helpers
  // ------------------------------------------------------------------

  private async _checkAnointmentStatus(messageBoxUrl: string): Promise<void> {
    const client = this._client
    if (!client || messageBoxUrl.replace(/\/+$/, '') !== this._host) return
    const lookup = ++this._lookup
    try {
      const identityKey = await client.getIdentityKey()
      if (lookup !== this._lookup) return
      const ads = await client.queryAdvertisements(identityKey)
      if (lookup !== this._lookup) return
      // A sender resolving an identity needs a single unambiguous service.
      const hosts = new Set(ads.map(ad => ad.host.replace(/\/+$/, '')))
      this._isHostAnointed = hosts.size === 1 && hosts.has(this._host)
      this._anointedHosts = ads.filter(ad => ad.host.replace(/\/+$/, '') === this._host)
      // A duplicate route or a later lookup outage does not justify paying
      // for the same advertisement again. Only an explicit revocation resets it.
      if (this._anointedHosts.length) this._submitted = true
    } catch (checkError) {
      if (lookup !== this._lookup) return
      console.warn('[PeerPayManager] Could not check anointment status:', checkError)
      this._isHostAnointed = false
      this._anointedHosts = []
    }
    this._emitChanged()
  }

  private _emitChanged() {
    this.emit('changed', this.getSnapshot())
  }
}
