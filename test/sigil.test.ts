import { describe, expect, it } from 'vitest'
import { counterpartyHue, counterpartyOf, sigilPalette, sigilPointOf } from '../src/lib/components/sigil/sigilModel'
import { patp } from '../src/lib/components/sigil/patp'

const key = '02' + 'ab'.repeat(32)
const lum = (hex: string) => { const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] }
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }

describe('sigil faces', () => {
  it('finds the other side from the labels Payments writes', () => {
    expect(counterpartyOf({ labels: ['peerpay', 'outbound', key.toUpperCase()] })).toEqual({ kind: 'identityKey', value: key })
    expect(counterpartyOf({ labels: ['legacy', 'outbound', 'to-address:1boatslrhtknngkdxeeobr76b53lettpyt'] })).toEqual({ kind: 'address', value: '1boatslrhtknngkdxeeobr76b53lettpyt' })
    expect(counterpartyOf({ labels: ['admin originator https://Game.example/'] })).toEqual({ kind: 'app', value: 'Game.example' })
    expect(counterpartyOf({ labels: ['legacy', 'inbound'], txid: 'ff'.repeat(32) })).toEqual({ kind: 'txid', value: 'ff'.repeat(32) })
    expect(counterpartyOf({})).toBeNull()
  })
  it('gives the same counterparty the same face, and different ones different faces', () => {
    const a = { kind: 'identityKey' as const, value: key }
    expect(sigilPointOf(a)).toBe(sigilPointOf({ ...a }))
    expect(sigilPointOf(a)).toMatch(/^~[a-z]{6}-[a-z]{6}$/)
    expect(sigilPointOf({ kind: 'txid', value: '01'.repeat(32) })).not.toBe(sigilPointOf({ kind: 'txid', value: '02'.repeat(32) }))
    expect(counterpartyHue(a)).toBeGreaterThanOrEqual(0)
    expect(patp(0)).toBe('~zod')
  })
  it('keeps symbol and tile at 4.5:1 or more at every hue, in both themes', () => {
    for (let hue = 0; hue < 360; hue++) for (const dark of [false, true]) {
      const { foreground, background } = sigilPalette(hue, dark)
      expect(contrast(foreground, background)).toBeGreaterThanOrEqual(4.5)
    }
  })
})

import { quickActionsFor } from '../src/lib/pages/Dashboard/activity/ActivityParts'

describe('activity rows: quick actions', () => {
  const tx = (satoshis: number, status = 'completed') => ({ satoshis, status, txid: 'ab'.repeat(32) }) as any
  const person = { counterparty: { kind: 'identityKey' as const, value: key }, payable: { recipient: key, kind: 'identity' as const } }
  it('offers paying again and saving for someone paid and not saved', () => {
    expect(quickActionsFor(tx(-500), person, true)).toEqual(['pay-again', 'save-contact', 'copy'])
    expect(quickActionsFor(tx(-500), { ...person, contact: { name: 'Rosa' } as any }, true)).toEqual(['pay-again', 'woc', 'copy'])
  })
  it('offers the app for an app action, checking for a pending one, copying for a failed one', () => {
    expect(quickActionsFor(tx(0), { counterparty: null, app: { domain: 'a.com', name: 'A' } }, true)).toEqual(['open-app', 'manage-app', 'copy'])
    expect(quickActionsFor(tx(-5, 'sending'), person, true)).toEqual(['check-again', 'woc', 'copy'])
    expect(quickActionsFor(tx(-5, 'unproven'), person, true)).toEqual(['save-contact', 'woc', 'copy'])
    expect(quickActionsFor({ ...tx(-5), labels: ['peerpay', 'outbound'] }, person, true)).toEqual(['save-contact', 'woc', 'copy'])
    expect(quickActionsFor(tx(-5, 'failed'), person, true)).toEqual(['copy'])
  })
  it('never offers paying an address it only knows from a lower-cased label, nor the explorer on a local network', () => {
    expect(quickActionsFor(tx(-500), { counterparty: { kind: 'address', value: '1boat' } }, false)).toEqual(['copy'])
    expect(quickActionsFor(tx(900), { counterparty: { kind: 'txid', value: 'x' } }, true)).toEqual(['woc', 'copy'])
  })
})

import { addressFromLabel, toAddressLabel } from '../src/lib/components/sigil/sigilModel'

describe('address payment labels', () => {
  it('survive the wallet lower-casing them and decode to the exact address', () => {
    const address = '1BoatSLRHtKNngkdXEeobR76b53LETtpyT'
    const label = toAddressLabel(address)
    expect(label).toMatch(/^to-address:[0-9a-f]{42}$/)
    expect(addressFromLabel(label.toLowerCase())).toBe(address)
    expect(counterpartyOf({ labels: ['legacy', 'outbound', label] })).toEqual({ kind: 'address', value: address })
    // older payments keep the lower-cased address they were stored with
    expect(addressFromLabel('to-address:1boatslrhtknngkdxeeobr76b53lettpyt')).toBe('1boatslrhtknngkdxeeobr76b53lettpyt')
    expect(addressFromLabel('legacy')).toBeNull()
  })
})

import { PrivateKey, Script } from '@bsv/sdk'
import { payerAddressOf, fromAddressLabel } from '../src/lib/components/sigil/sigilModel'

describe('who paid an address payment', () => {
  it("reads the payer's address from the first input, and labels it so it survives lower-casing", () => {
    const key = PrivateKey.fromRandom().toPublicKey()
    const unlocking = new Script([{ op: 71, data: new Array(71).fill(1) }, { op: 33, data: key.encode(true) as number[] }])
    const payer = payerAddressOf({ inputs: [{ unlockingScript: unlocking }] } as any, 'main')
    expect(payer).toBe(key.toAddress('mainnet'))
    expect(counterpartyOf({ labels: ['legacy', 'inbound', fromAddressLabel(payer!).toLowerCase()] })).toEqual({ kind: 'address', value: payer })
    expect(payerAddressOf({ inputs: [] } as any, 'main')).toBeNull()
  })
})
