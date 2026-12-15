/**
 * The way out when the device password is forgotten: reset this computer's lock so the wallet
 * can be restored with its recovery phrase (or, for a WAB wallet, phone number and recovery key).
 *
 * Only for a locked vault, never an open one. It deletes the vault (the device password and
 * biometric wraps, and the snapshot, key and phrase sealed under them) and this computer's
 * wallet state in local storage, with the same rules as logout (payment requests, kept direct
 * payments, outboxes and direct-pay state stay). The wallet's database files are not touched,
 * so restoring the same phrase reopens the same history.
 *
 * It does not create or touch WalletService: the wallet tree is not running behind the lock
 * screen on a cold start, and the caller reloads the window afterwards.
 */
import * as secrets from './secrets'
import { clearLocalWalletStorage } from './WalletService'

export class ResetRefusedError extends Error {
  constructor() {
    super('Only a locked wallet can be reset from the lock screen.')
    this.name = 'ResetRefusedError'
  }
}

export async function resetForgottenDevicePassword(storage: Storage = localStorage): Promise<void> {
  const status = await secrets.vaultStatus()
  if (!status.hasVault || !status.locked) throw new ResetRefusedError()

  await secrets.destroyVault()
  clearLocalWalletStorage({ preservePayments: true }, storage)
  secrets.clearCache()
}
