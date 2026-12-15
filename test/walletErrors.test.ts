import { describe, expect, it } from 'vitest'
import { plainWalletError } from '../src/lib/utils/walletErrors'
import { resources } from '../src/lib/i18n/translations'

const t = (key: string, options?: Record<string, unknown>) => options ? `${key}:${options.count}` : key
const RAW = 'Storage method createAction failed: Insufficient funds in the available inputs to cover the cost of the required outputs and the transaction fee (51 more satoshis are needed, for a total of 51), plus whatever would be required in order to pay the fee to unlock and spend the outputs used to provide the additional satoshis.'

describe('plainWalletError', () => {
  it('turns insufficient funds into plain words with the amount needed', () => {
    expect(plainWalletError(RAW, t)).toBe('wallet_err_insufficient_amount:51')
    expect(plainWalletError(RAW.replace('51 more', '1,250 more'), t)).toBe('wallet_err_insufficient_amount:1250')
  })
  it('without an amount, still plain', () => {
    expect(plainWalletError('WERR_INSUFFICIENT_FUNDS', t)).toBe('wallet_err_insufficient')
  })
  it.each([
    ['Storage method createAction failed: Unable to broadcast transaction at this time.', 'wallet_err_not_sent'],
    ['WERR_REVIEW_ACTIONS: Undelayed createAction or signAction results require review.', 'wallet_err_not_sent'],
    ['Undelayed createAction or signAction results require review.', 'wallet_err_not_sent'],
    ['Configured network chain is invalid or does not match across services.', 'wallet_err_network_chain'],
    ['Storage method listActions failed: SQLITE_BUSY: database is locked', 'wallet_err_busy'],
    ["WalletStorageManager is not accessing user's active storage or there are conflicting active stores configured.", 'wallet_err_not_ready'],
    ['Wallet manager not available', 'wallet_err_not_ready'],
    ['Failed to make storage available: boom', 'wallet_err_not_ready'],
    ['TypeError: fetch failed', 'wallet_err_offline'],
    ['getaddrinfo ENOTFOUND arc.taal.com', 'wallet_err_offline'],
    ['timeout of 30000ms exceeded', 'wallet_err_offline'],
    ['Server responded with 503', 'wallet_err_offline'],
    ['Access is denied due to an authorization error.', 'wallet_err_unauthorized'],
    ['The identityKey parameter must be a valid public key.', 'wallet_err_invalid'],
    ['The required txid parameter is missing.', 'wallet_err_invalid'],
    ['An internal error has occurred.', 'wallet_err_generic'],
    ['Not implemented.', 'wallet_err_generic'],
  ])('%s → %s', (raw, key) => {
    expect(plainWalletError(raw, t)).toBe(key)
  })

  it('leaves the app\'s own plain messages alone, even when they mention timing or servers', () => {
    for (const plain of ['The wallet is not ready for app requests.', 'Signing timed out. Try again.', 'Server responded with 404', 'Wait for the wallet to finish opening before removing it.']) {
      expect(plainWalletError(plain, t)).toBe(plain)
    }
  })

  it('drops the storage wrapper from anything else, and leaves other messages alone', () => {
    expect(plainWalletError('Storage method listOutputs failed: No storage matches backup-2.', t)).toBe('No storage matches backup-2.')
    expect(plainWalletError('Couldn’t open your wallet', t)).toBe('Couldn’t open your wallet')
  })
  it('reads well in English, within two lines', () => {
    const en = resources.en.translation as Record<string, string>
    const english = (key: string, options?: Record<string, unknown>) => en[key].replace('{{count}}', String(options?.count))
    expect(plainWalletError(RAW, english)).toBe('Not enough in your wallet. Add at least 51 sats with Get paid, then try again.')
  })
})
