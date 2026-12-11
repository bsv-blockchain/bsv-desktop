import { describe, it, expect, beforeEach, vi } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { LockingScript, Transaction, Utils } from '@bsv/sdk'
import {
  checkRevocation, checkRevocationOnce, clearRevocationCache, expiryState, findExpiry, formatExpiryDate,
  isNotRevocable, parseExpiryValue, parseOutpoint, type RevocationServices,
} from '../src/lib/pages/Dashboard/MyIdentity/certificateStatus'

const read = (file: string) => fs.readFileSync(path.join(__dirname, '../src/lib', file), 'utf-8')

/** A transaction whose output 0 is a unique script, and its outpoint. */
function revocationTx() {
  const tx = new Transaction()
  tx.addOutput({ lockingScript: LockingScript.fromASM('OP_TRUE OP_RETURN 0011223344'), satoshis: 1 })
  return { rawTx: tx.toBinary(), txid: tx.id('hex'), script: Utils.toHex(tx.outputs[0].lockingScript.toBinary()) }
}

function services(isUtxo: boolean | undefined, extra: Partial<RevocationServices> = {}) {
  const { rawTx, txid, script } = revocationTx()
  const s = {
    getRawTx: vi.fn(async () => ({ rawTx })),
    getUtxoStatus: vi.fn(async () => (isUtxo === undefined ? { status: 'error' as const } : { status: 'success' as const, isUtxo })),
    ...extra,
  }
  return { services: s, outpoint: `${txid}.0`, script }
}

describe('revocation outpoint', () => {
  it('parses txid.vout and spots the all-zero "not revocable" outpoint', () => {
    expect(parseOutpoint(`${'ab'.repeat(32)}.3`)).toEqual({ txid: 'ab'.repeat(32), vout: 3 })
    expect(parseOutpoint('nope')).toBeNull()
    expect(parseOutpoint(`${'ab'.repeat(31)}.0`)).toBeNull()
    expect(isNotRevocable(`${'0'.repeat(64)}.0`)).toBe(true)
    expect(isNotRevocable(`${'ab'.repeat(32)}.0`)).toBe(false)
  })
})

describe('checkRevocation', () => {
  it('says revoked only when the outpoint is conclusively spent', async () => {
    const spent = services(false)
    expect(await checkRevocation(spent.services, spent.outpoint)).toBe('revoked')
    expect(spent.services.getUtxoStatus).toHaveBeenCalledWith(spent.script, 'script', spent.outpoint)
    const unspent = services(true)
    expect(await checkRevocation(unspent.services, unspent.outpoint)).toBe('valid')
  })

  it("is 'unknown' when a look fails, finds nothing, or is slow; the zero outpoint isn't looked up", async () => {
    const failed = services(undefined)
    expect(await checkRevocation(failed.services, failed.outpoint)).toBe('unknown')
    const noTx = services(false, { getRawTx: vi.fn(async () => ({})) })
    expect(await checkRevocation(noTx.services, noTx.outpoint)).toBe('unknown')
    const throws = services(false, { getRawTx: vi.fn(async () => { throw new Error('offline') }) })
    expect(await checkRevocation(throws.services, throws.outpoint)).toBe('unknown')
    const wrongVout = services(false)
    expect(await checkRevocation(wrongVout.services, wrongVout.outpoint.replace(/\.0$/, '.5'))).toBe('unknown')
    const slow = services(false, { getRawTx: vi.fn(() => new Promise<never>(() => {})) })
    expect(await checkRevocation(slow.services, slow.outpoint, 20)).toBe('unknown')
    const zero = services(false)
    expect(await checkRevocation(zero.services, `${'0'.repeat(64)}.0`)).toBe('not-revocable')
    expect(zero.services.getRawTx).not.toHaveBeenCalled()
  })

  it('refuses a transaction that is not the one asked for', async () => {
    const other = services(false)
    expect(await checkRevocation(other.services, `${'cd'.repeat(32)}.0`)).toBe('unknown')
  })
})

describe('checkRevocationOnce', () => {
  beforeEach(() => clearRevocationCache())

  it('looks each outpoint up once per network, and asks again after an unknown', async () => {
    const spent = services(false)
    await checkRevocationOnce(spent.services, 'main', spent.outpoint)
    await checkRevocationOnce(spent.services, 'main', spent.outpoint)
    expect(spent.services.getRawTx).toHaveBeenCalledTimes(1)
    await checkRevocationOnce(spent.services, 'test', spent.outpoint)
    expect(spent.services.getRawTx).toHaveBeenCalledTimes(2)

    clearRevocationCache()
    const failed = services(undefined)
    expect(await checkRevocationOnce(failed.services, 'main', failed.outpoint)).toBe('unknown')
    await Promise.resolve()
    await checkRevocationOnce(failed.services, 'main', failed.outpoint)
    expect(failed.services.getRawTx).toHaveBeenCalledTimes(2)
  })
})

describe('expiry', () => {
  it('reads the usual field names, any case or separator', () => {
    expect(findExpiry({ name: 'Ann', expires: '2027-03-03' })?.toISOString()).toBe('2027-03-03T23:59:59.000Z')
    expect(findExpiry({ ValidUntil: '2027-03-03T10:00:00Z' })?.toISOString()).toBe('2027-03-03T10:00:00.000Z')
    expect(findExpiry({ valid_until: '2027-03-03' })).not.toBeNull()
    expect(findExpiry({ 'Expiry Date': '2027-03-03' })).not.toBeNull()
    expect(findExpiry({ exp: '1804032000' })?.toISOString()).toBe('2027-03-03T00:00:00.000Z')
    expect(findExpiry({ exp: 1804032000000 })?.toISOString()).toBe('2027-03-03T00:00:00.000Z')
    expect(findExpiry({ name: 'Ann' })).toBeNull()
    expect(findExpiry(undefined)).toBeNull()
  })

  it('ignores values that are not a plausible date', () => {
    for (const value of ['soon', '3/4/27', '2027-02-31', '2027-13-01', '', '12', '1700-01-01', null, {}, -5]) expect(parseExpiryValue(value), String(value)).toBeNull()
    expect(findExpiry({ expires: 'never', expiry: '2030-01-01' })?.getUTCFullYear()).toBe(2030)
  })

  it('says expired once the date has passed', () => {
    const now = Date.UTC(2027, 2, 4)
    expect(expiryState({ expires: '2027-03-03' }, now)?.kind).toBe('expired')
    expect(expiryState({ expires: '2027-03-05' }, now)?.kind).toBe('expires')
    expect(expiryState({}, now)).toBeNull()
  })

  it('formats the date in the app language', () => {
    const date = new Date(Date.UTC(2027, 2, 3, 23, 59, 59))
    expect(formatExpiryDate(date, 'en-GB')).toBe('3 March 2027')
    expect(formatExpiryDate(date, 'fr')).toBe('3 mars 2027')
  })
})

describe('My identity wiring', () => {
  it('checks revocation in the background and shows only "revoked"', () => {
    const page = read('pages/Dashboard/MyIdentity/index.tsx')
    expect(page).toContain('checkRevocationOnce(revocationServices, chain, outpoint)')
    expect(page).toContain("revoked={revocation[cert.revocationOutpoint] === 'revoked'}")
    const card = read('pages/Dashboard/MyIdentity/CertificateCard.tsx')
    expect(card).toContain("t('idprof_cert_revoked')")
    expect(card).toContain('expiryState(certificate.decryptedFields')
  })

  it('names the relinquish action for what it does', () => {
    const card = read('pages/Dashboard/MyIdentity/CertificateCard.tsx')
    expect(card).toContain('relinquishCertificate')
    expect(card).toContain("t('idprof_cert_remove')")
    expect(card).toContain("t('idprof_cert_remove_confirm_body')")
    expect(card).not.toContain("t('certificate_chip_revoke')")
    expect(card).not.toContain('a11y_identity_revoke_confirm')
  })
})
