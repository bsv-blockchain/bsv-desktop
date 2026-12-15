import { describe, expect, it } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { certificateHolders, fieldNames, holderExpiry } from '../src/lib/pages/Dashboard/CertificateAccess/holdersModel'

const read = (file: string) => fs.readFileSync(path.join(__dirname, '../src/lib', file), 'utf-8')

const TYPE = 'z40BOInXkI8m7f/wBrv4MJ09bZfzZbTj2fJqCtONqCY='
const OTHER_TYPE = 'mffUklUzxbHr65xLohn0hRL0Tq2GjW1GYF/OPfzqJ6A='

describe('apps that can see a certificate type', () => {
  it('keeps only grants for this type, one entry per app, sorted by site', () => {
    const holders = certificateHolders([
      { originator: 'zeta.com', certType: TYPE, certFields: ['firstName'], expiry: 2_000_000_000, txid: 'a', outputIndex: 0 },
      { originator: 'https://alpha.com', certType: TYPE, certFields: ['email'], expiry: 1_900_000_000, txid: 'b', outputIndex: 0 },
      { originator: 'alpha.com', certType: TYPE, certFields: ['email', 'lastName'], expiry: 1_950_000_000, txid: 'c', outputIndex: 0 },
      { originator: 'beta.com', certType: OTHER_TYPE, certFields: ['phoneNumber'], expiry: 2_000_000_000, txid: 'd', outputIndex: 0 },
      { originator: '', certType: TYPE, certFields: ['x'], expiry: 1, txid: 'e', outputIndex: 0 },
    ], TYPE)
    expect(holders.map(holder => holder.originator)).toEqual(['https://alpha.com', 'zeta.com'])
    expect(holders[0].fields).toEqual(['email', 'lastName'])
    expect(holders[0].grants.map(grant => grant.txid)).toEqual(['b', 'c'])
    expect(holders[0].expiry).toBe(1_950_000_000)
  })

  it("treats a grant that doesn't expire as the app's access not expiring", () => {
    const [holder] = certificateHolders([
      { originator: 'a.com', certType: TYPE, expiry: 1_900_000_000 },
      { originator: 'a.com', certType: TYPE, expiry: 0 },
      { originator: 'a.com', certType: TYPE, expiry: 2_000_000_000 },
    ], TYPE)
    expect(holder.expiry).toBe(0)
    expect(holder.fields).toEqual([])
  })

  it('is empty when no app holds this type', () => {
    expect(certificateHolders([{ originator: 'a.com', certType: OTHER_TYPE }], TYPE)).toEqual([])
    expect(certificateHolders([], TYPE)).toEqual([])
  })

  it("uses the type's friendly field names where it has them", () => {
    expect(fieldNames(['firstName', 'secret'], { firstName: { friendlyName: 'First name' } })).toEqual(['First name', 'secret'])
  })

  it('says when access ends', () => {
    const now = 1_800_000_000_000
    expect(holderExpiry(0, now)).toEqual({ kind: 'never' })
    expect(holderExpiry(1_700_000_000, now)).toEqual({ kind: 'expired' })
    expect(holderExpiry(1_900_000_000, now)).toEqual({ kind: 'expires', at: new Date(1_900_000_000_000) })
  })
})

describe('certificate type page', () => {
  it('lists the apps holding the type, filtered by type, with a confirmed revoke', () => {
    const page = read('pages/Dashboard/CertificateAccess/index.tsx')
    expect(page).toMatch(/<CertificateHolders certType=\{certType\}/)
    expect(page).not.toMatch(/Certificate definition not found/)
    expect(page).toMatch(/trustx_cert_not_found_title/)
    const holders = read('pages/Dashboard/CertificateAccess/CertificateHolders.tsx')
    expect(holders).toMatch(/listCertificateAccess\(\{ certType \}\)/)
    expect(holders).toMatch(/trustx_cert_holders_empty/)
    expect(holders).toMatch(/<SkeletonRegion label=\{t\('trustx_cert_holders_loading'\)\}/)
    expect(holders).toMatch(/<AppTile /)
    expect(holders).toMatch(/cert_access_list_revoke_dialog_title/)
  })

  it('says an app list asked to show itself empty is empty, instead of a blank list', () => {
    const list = read('components/CertificateAccessList/index.tsx')
    expect(list).toMatch(/trustx_cert_list_empty_app/)
  })
})
