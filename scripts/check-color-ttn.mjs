// Read-only BRC-100 client for a normal, local BSV Desktop profile.
// Run --deny, then --approve. Use --discover separately to check TTN SHIP.
import { pathToFileURL } from 'node:url'
import { ASSETS_SELECTOR } from '@bsv/color-permission-module'
import { HTTPSOverlayLookupFacilitator, LookupResolver } from '@bsv/sdk'
import { assertTtnWallet } from '../integrations/epic-fixed-invoice/chain.mjs'

const app = '1color-ttn-qa.localhost'
const tracker = 'https://staging-overlay.babbage.systems'

export async function checkConsent(decision, port = 23321) {
  if (!['deny', 'approve'].includes(decision)) throw Error('Expected deny or approve')
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid wallet port')

  // The HTTP bridge strips BRC-205 capabilities from getVersion. Exercise the
  // actual p color basket and require the module's specific permission errors.
  async function read(method, args) {
    const response = await fetch(`http://127.0.0.1:${port}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Originator: app },
      body: JSON.stringify(args),
      redirect: 'error',
      signal: AbortSignal.timeout(120000)
    })
    const data = await response.json()
    if (response.ok) return data
    if (data.code === 'ERR_COLOR_LOCAL_STORAGE_REQUIRED')
      throw Error('Select a local TTN profile with local primary storage.')
    // Do not print wallet data or opaque error bodies.
    const error = Error(`Wallet refused ${method} (HTTP ${response.status})`)
    if (response.status === 400) error.name = data.name ?? 'Error'
    throw error
  }

  async function inventory(seekPermission, expectedError) {
    await assertTtnWallet({
      getNetwork: args => read('getNetwork', args),
      getHeaderForHeight: args => read('getHeaderForHeight', args)
    })
    let result
    try {
      result = await read('listOutputs', { basket: ASSETS_SELECTOR, limit: 1, seekPermission })
    } catch (error) {
      if (expectedError && error.name === expectedError) return
      throw error
    }
    if (expectedError)
      throw Error('Unexpected token access. Start with a fresh wallet session and check your decision.')
    const { totalOutputs, outputs } = result
    if (!Number.isSafeInteger(totalOutputs) || totalOutputs < 0 ||
        !Array.isArray(outputs) || outputs.length !== Math.min(1, totalOutputs))
      throw Error('Invalid 1Color inventory response')
  }

  const required = 'ColorPermissionRequiredError'
  await inventory(false, required)
  await inventory(true, decision === 'deny' ? 'ColorConsentDeclinedError' : undefined)
  await inventory(false, decision === 'deny' ? required : undefined)
}

export async function discover() {
  // Exercise the same TTN discovery as createShipColorProvider, but never
  // follow a new advertisement to an unreviewed host or submit a transaction.
  const https = new HTTPSOverlayLookupFacilitator()
  const resolver = new LookupResolver({
    networkPreset: 'teratestnet',
    facilitator: {
      lookup(url, ...args) {
        if (url !== tracker) throw Error('Unexpected TTN discovery endpoint')
        return https.lookup(url, ...args)
      }
    }
  })
  const counts = {}
  for (const topic of ['tm_color', 'tm_mandala']) {
    const answer = await resolver.query({ service: 'ls_ship', query: { topics: [topic] } }, 10000)
    if (answer.type !== 'output-list' || !Array.isArray(answer.outputs))
      throw Error('Invalid TTN discovery response')
    counts[topic] = answer.outputs.length
  }
  return counts
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [option, port, ...extra] = process.argv.slice(2)
    if (option === '--discover' && !port) {
      const counts = await discover()
      console.log('TTN SHIP results (unverified advertisement counts only)', counts)
      console.log('This does not check a manually configured Mandala overlay or authorize a transfer.')
      if (!counts.tm_color) process.exitCode = 2
    } else if (['--deny', '--approve'].includes(option) && !extra.length) {
      const decision = option.slice(2)
      console.log(`In BSV Desktop, ${decision} the request from ${app} to see token balances and activity.`)
      await checkConsent(decision, port === undefined ? undefined : Number(port))
      console.log(`TTN 1Color inventory permission (${decision}) and follow-up read passed. No transaction requested.`)
    } else {
      throw Error('Usage: node scripts/check-color-ttn.mjs --discover | (--deny | --approve) [wallet-port]')
    }
  } catch (error) {
    console.error(error.name, error.message)
    process.exitCode = 1
  }
}
