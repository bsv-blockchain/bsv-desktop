/**
 * Real ports for the Troubleshoot wallet check. Each port checks one area and
 * repairs it automatically. Dependencies are injected so the logic is testable.
 */
import type { WalletService } from '../WalletService'
import { getWalletBackupTime } from './backupMarker'
import type { StepOutcome, WalletCheckPorts } from './runWalletCheck'
import { readCount } from '../../utils/listOutputsCount'

export interface PeerPayView { client: { listIncomingPayments(): Promise<Array<{ token: { amount: number } }>>; acceptPayment(p: any): Promise<unknown> } | null; isHostAnointed: boolean }
export interface WalletClassLike {
  listFailedActions(args: { labels: string[]; limit: number; offset?: number }, unfail?: boolean): Promise<{ totalActions: number }>
  reviewSpendableOutputs(all?: boolean, release?: boolean): Promise<{ totalOutputs: number | string }>
}
export interface WalletCheckDeps {
  wallet: { getHeight(args: object): Promise<{ height: number }> }
  walletClass: WalletClassLike | null // null in remote-storage mode
  peerPay: () => PeerPayView // read live: setting the URL creates the client
  useMessageBox: () => boolean
  loginType: string // only 'mnemonic' and 'direct-key' have a phrase to save on the Back up page
  refreshAdvertisement?: () => Promise<void>
  refreshAppWallet: () => Promise<void>
  repairCertTrust: () => Promise<{ trusted: boolean | null; repaired: boolean }>
  profileId: number[] | null
  fetch: (url: string, init?: RequestInit) => Promise<{ ok: boolean; status: number }>
  sleep: (ms: number) => Promise<void>
  storage: Pick<Storage, 'getItem'>
  /** The app-wide message box receiver's intake (MessageBoxAutoReceiver.takeWaiting); null when it is not running. */
  receiveWaiting?: () => Promise<{ count: number; sats: number; failed: number } | null>
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

const NO_REMOTE: StepOutcome = { status: 'skipped', message: 'Not available with remote storage' }

export function createWalletCheckPorts(deps: WalletCheckDeps): WalletCheckPorts {
  const probeHttp = async (): Promise<boolean> => {
    try {
      await deps.fetch('http://127.0.0.1:3321/getVersion', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(3000)
      })
      return true
    } catch { return false }
  }

  return {
    async network() {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          await deps.wallet.getHeight({})
          return { status: 'ok', message: 'Connected to the BSV network' }
        } catch {
          if (attempt < 2) await deps.sleep(attempt === 0 ? 1000 : 2000)
        }
      }
      return { status: 'error', message: "Can't reach the BSV network. Check that you're online, then run again." }
    },

    async connections() {
      const fixed: string[] = []
      let httpUp = await probeHttp()
      if (!httpUp) {
        try { await deps.refreshAppWallet() } catch { /* ignore */ }
        httpUp = await probeHttp()
        if (httpUp) fixed.push('Reconnected apps to your wallet')
      }
      let cert: { trusted: boolean | null; repaired: boolean }
      try { cert = await deps.repairCertTrust() } catch { cert = { trusted: null, repaired: false } }
      if (cert.repaired) fixed.push('Trusted the secure app connection')
      if (!httpUp) return { status: 'error', message: "Apps can't reach your wallet. Restart BSV Browser.", fixed }
      if (cert.trusted === false) return { status: 'error', message: "Your computer doesn't trust the secure app connection. Restart BSV Browser and choose Trust certificate.", fixed }
      return { status: 'ok', message: fixed.length ? 'Fixed app connections' : 'Apps can reach your wallet', fixed }
    },

    async transactions() {
      const wc = deps.walletClass
      if (!wc) return NO_REMOTE
      const fixed: string[] = []
      const failed = (await wc.listFailedActions({ labels: [], limit: 1000 }, true)).totalActions
      if (failed > 0) fixed.push(`Retried ${plural(failed, 'failed transaction', 'failed transactions')}`)
      return { status: 'ok', message: fixed.length ? 'Fixed transactions' : 'Transactions are fine', fixed }
    },

    async coins() {
      if (!deps.walletClass) return NO_REMOTE
      const n = readCount((await deps.walletClass.reviewSpendableOutputs(true, true)).totalOutputs, 'Updated coins')
      if (n > 0) return { status: 'ok', message: 'Updated coins', fixed: [`Updated ${plural(n, 'coin that was', 'coins that were')} already spent`] }
      return { status: 'ok', message: 'Coins match the blockchain' }
    },

    async messageBox() {
      const fixed: string[] = []
      // Off means the user opted out (the default is on): never turn it back on.
      if (!deps.useMessageBox()) return { status: 'skipped', message: 'Message box is turned off in Settings' }
      if (!deps.peerPay().client) return { status: 'error', message: "Message box couldn't start. Run the check again in a moment.", fixed }
      // Local basket entries can be stale or for a different host. Never
      // purchase another advertisement to diagnose a failed lookup.
      await deps.refreshAdvertisement?.()
      if (!deps.peerPay().isHostAnointed) return {
        status: 'attention', message: 'We couldn’t verify your receiving service. Share your payment link to get paid.',
        fixed, action: { label: 'Receive', to: '/dashboard/payments?tab=receive' }
      }
      return { status: 'ok', message: 'Others can find you for payments', fixed }
    },

    async payments() {
      const client = deps.peerPay().client
      if (!client) return { status: 'skipped', message: 'No message box' }
      // While payments are received automatically, take them the same way, so each is accepted
      // once and recorded, toasted and deduplicated like any other (desktop review finding 4).
      const received = await deps.receiveWaiting?.()
      if (received) {
        const fixed = received.count > 0 ? [`Received ${plural(received.count, 'payment', 'payments')} (${received.sats} satoshis)`] : []
        if (received.failed > 0) return { status: 'attention', message: `${plural(received.failed, "payment couldn't", "payments couldn't")} be added to your wallet yet. Retry under Arrived while you were away.`, fixed, action: { label: 'Open Payments', to: '/dashboard/payments?tab=receive' } }
        return received.count > 0 ? { status: 'ok', message: 'Received payments', fixed } : { status: 'ok', message: 'No payments waiting' }
      }
      // Keep acceptance, acknowledgement and duplicate suppression in the
      // active receiver. A stopped session must not start a second intake.
      return { status: 'attention', message: 'Open Receive when your wallet is ready to check for payments.', action: { label: 'Receive', to: '/dashboard/payments?tab=receive' } }
    },

    async backup() {
      if (deps.loginType !== 'mnemonic' && deps.loginType !== 'direct-key') return { status: 'skipped', message: 'Uses your recovery key and password' }
      if (!deps.profileId) return { status: 'skipped', message: 'No active profile' }
      if (getWalletBackupTime(deps.profileId, deps.storage)) return { status: 'ok', message: 'Wallet backed up' }
      return { status: 'attention', message: 'Back up your wallet so you can recover it if this computer is lost.', action: { label: 'Back up now', to: '/dashboard/settings/backup' } }
    },
  }
}

export function walletCheckDepsFromService(svc: WalletService, refreshAppWallet: () => Promise<void>): WalletCheckDeps {
  const wallet = svc.wallet as any
  if (!wallet) throw new Error('The wallet is not ready yet. Try again in a moment.')
  return {
    wallet,
    walletClass: svc.useRemoteStorage ? null : wallet,
    peerPay: () => { const s = svc.peerPay.getSnapshot(); return { client: s.peerPayClient as any, isHostAnointed: s.isHostAnointed } },
    useMessageBox: () => svc.useMessageBox,
    loginType: svc.loginType,
    refreshAdvertisement: () => svc.peerPay.checkAnointmentStatus(svc.messageBoxUrl),
    refreshAppWallet,
    repairCertTrust: async () => window.electronAPI?.cert?.checkAndRepair ? window.electronAPI.cert.checkAndRepair() : { trusted: null, repaired: false },
    profileId: svc.activeProfile?.id?.length ? Array.from(svc.activeProfile.id) : null,
    fetch: (url, init) => window.fetch(url, init),
    sleep: ms => new Promise(r => setTimeout(r, ms)),
    storage: window.localStorage,
    receiveWaiting: () => svc.messageBoxReceiver.takeWaiting(),
  }
}
