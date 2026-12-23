import test from 'node:test'
import assert from 'node:assert/strict'
import { createColorModule } from '@bsv/color-permission-module'
import { WalletPermissionsManager } from '@bsv/wallet-toolbox-client'
import { createColorConsentGate } from '../src/lib/permissionModules/color/consentGate.ts'
import { checkConsent } from './check-color-ttn.mjs'

// TTN, height 44000. No live wallet, funds, or overlay required.
const header = [
  '00000020',
  '22e7010e6884c1403a5e0bda1e51bc7159f88b1ae87a880d66fd1d6700000000',
  '1000c5014d7c50c7a23c3210fedc2de592052ff4bbf93e14504966b9321ae237',
  '8253146bffff001d86d70c05'
].join('')

function bridge(t, listOutputs, network = 'testnet', checkpoint = header) {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { origin, pathname } = new URL(url)
    assert.equal(origin, 'http://127.0.0.1:23321')
    assert.equal(options.redirect, 'error')
    const args = JSON.parse(options.body)
    if (pathname === '/getNetwork') return Response.json({ network })
    if (pathname === '/getHeaderForHeight') {
      assert.deepEqual(args, { height: 44000 })
      return Response.json({ header: checkpoint })
    }
    assert.equal(pathname, '/listOutputs')
    assert.deepEqual(args, { basket: 'p color assets', limit: 1, seekPermission: args.seekPermission })
    try {
      return Response.json(await listOutputs(args, options.headers.Originator))
    } catch ({ name, code }) {
      return Response.json({ name, code }, { status: 400 })
    }
  })
}

test('the BRC-207 module denies, asks again, then honors only the approved inventory grant', async t => {
  const prompts = []
  const gate = createColorConsentGate({
    adminOriginator: 'wallet.localhost',
    prompt: async (app, request) => {
      const { type, basket } = JSON.parse(request)
      prompts.push({ app, type, basket })
      return prompts.length === 2
    }
  })
  const reads = t.mock.fn(async () => ({ totalOutputs: 0, outputs: [] }))
  const wallet = { listOutputs: reads }
  const color = createColorModule({ wallet, provider: {}, requestTokenAccess: gate })
  t.after(() => color.dispose())
  const manager = new WalletPermissionsManager(wallet, 'wallet.localhost', {
    permissionModules: { color }
  })
  bridge(t, manager.listOutputs.bind(manager))
  await checkConsent('deny')
  assert.equal(reads.mock.callCount(), 0)
  await checkConsent('approve')
  assert.equal(reads.mock.callCount(), 2)
  const prompt = { app: '1color-ttn-qa.localhost', type: 'color_access', basket: 'p color assets' }
  assert.deepEqual(prompts, [prompt, prompt])
  await assert.rejects(checkConsent('approve'), /Unexpected token access/)
})

for (const [network, checkpoint] of [['mainnet', header], ['testnet', '00'.repeat(80)]]) {
  test(`rejects ${network} without a TTN match before seeking access`, async t => {
    const read = t.mock.fn()
    bridge(t, read, network, checkpoint)
    await assert.rejects(checkConsent('approve'), /TTN/)
    assert.equal(read.mock.callCount(), 0)
  })
}

test('storage failure is not consent denial', async t => {
  bridge(t, () => { throw Object.assign(Error(), { code: 'ERR_COLOR_LOCAL_STORAGE_REQUIRED' }) })
  await assert.rejects(checkConsent('deny'), /local primary storage/)
})
