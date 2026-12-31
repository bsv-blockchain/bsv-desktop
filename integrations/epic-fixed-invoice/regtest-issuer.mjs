// Bundled only by the paired regtest server. No preload, vault, or mainnet services.
import { Wallet } from '@bsv/wallet-toolbox-client'
import { openDesktopProfile } from 'epic-qa-profile'
import { mountInvoicePanel } from './panel.mjs'
import { openAccount } from './wallet.mjs'

const genesis = '0f9188f13cb7b2c71f2a335e3a4fc328bf5beb436012afca590b1a11466e2206'
const invoice = document.getElementById('invoice')
const amount = document.getElementById('balance')
const receipt = document.getElementById('receipt')
const txid = document.getElementById('txid')

async function start() {
  if (location.origin !== 'http://127.0.0.1:17465' || location.pathname !== '/Issuer.html')
    throw Error('Use the paired loopback issuer.')
  const profile = await openDesktopProfile('Issuer', Wallet)
  const { wallet, originator, identity, chain, request, withAccountLock, outputs, balance } = profile
  if (chain.genesis !== genesis || chain.branch !== 'regtest') throw Error('Regtest required.')

  let live = true
  let refreshId = 0
  async function refresh() {
    const id = ++refreshId
    const state = account.read()
    const credit = state?.credit ?? state?.provisionalCredit
    receipt.hidden = true
    try {
      const total = await balance()
      if (credit) {
        const matches = (await outputs()).filter(o => o.outpoint === credit && o.satoshis === state.amount)
        if (matches.length !== 1) throw Error('Check the regtest credit.')
      }
      if (!live || id !== refreshId) return
      amount.textContent = total.toLocaleString('en-US') + ' sats'
      if (credit) {
        txid.textContent = credit.split('.')[0]
        receipt.hidden = false
      }
    } catch {
      if (live && id === refreshId) amount.textContent = 'Could not verify wallet outputs'
    }
  }

  // The disposable wallet has no vault. The regular invoice review still requires approval.
  const options = {
    role: 'issuer', wallet, originator, expectedIdentity: identity,
    isCurrent: () => live,
    beginOperation: () => () => {},
    onBalanceChange: () => void refresh()
  }
  const account = await openAccount(options, { chain, request, withAccountLock })
  await refresh()
  const unmount = mountInvoicePanel(invoice, options, async () => account, 'BSV regtest')
  window.addEventListener('pagehide', () => {
    live = false
    unmount()
  }, { once: true })
}

start().catch(() => {
  amount.textContent = 'Unavailable'
  invoice.textContent = 'Could not open the isolated regtest wallet. Check the pairing and local server.'
})
