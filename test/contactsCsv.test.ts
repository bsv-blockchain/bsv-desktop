import { describe, expect, it } from 'vitest'
import { parseCsv } from '../src/lib/pages/Dashboard/activity/activityCsv'
import { contactsCsv, contactsCsvFileName, planContactsImport, type ContactsCsvWords, type RecipientCheck } from '../src/lib/pages/Dashboard/Contacts/contactsCsv'
import { PublicKey } from '@bsv/sdk'
import { kindOf, type Contact } from '../src/lib/pages/Dashboard/Contacts/contactsModel'

const KEY = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
const KEY2 = '02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5'
const ADDRESS = '1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH'
const TEST_ADDRESS = 'mrCDrCybB6J1vRfbwM5hemdJz73FwDBC8r'
const words: ContactsCsvWords = { headers: ['Name', 'Recipient', 'Kind', 'Favourite', 'Added'], kinds: { identity: 'Person', address: 'BSV address' }, yes: 'Yes', no: 'No' }
const spanish: ContactsCsvWords = { headers: ['Nombre', 'Destinatario', 'Tipo', 'Favorito', 'Añadido'], kinds: { identity: 'Persona', address: 'Dirección BSV' }, yes: 'Sí', no: 'No' }
// Mainnet only, as the Add contact sheet checks (the page uses parsePaymentTarget).
const check: RecipientCheck = value => {
  const kind = kindOf(value)
  if (!kind || (kind === 'address' && !value.startsWith('1'))) return null
  if (kind === 'identity') { try { PublicKey.fromString(value.toLowerCase()) } catch { return null } }
  return { kind, recipient: kind === 'identity' ? value.toLowerCase() : value }
}
const rosa: Contact = { kind: 'identity', recipient: KEY, name: 'Rosa, "the" Parks', favourite: true, source: 'manual', addedAt: Date.UTC(2026, 2, 12, 9, 41) }
const shop: Contact = { kind: 'address', recipient: ADDRESS, name: '=HYPERLINK("x")', favourite: false, source: 'scan', addedAt: 0 }

describe('CSV parsing', () => {
  it('reads quoted fields with commas, quotes and line breaks, CRLF or LF, and drops the BOM', () => {
    expect(parseCsv('﻿a,"b, c","say ""hi"""\r\n"two\nlines",x\n\n,last\n')).toEqual([['a', 'b, c', 'say "hi"'], ['two\nlines', 'x'], ['', 'last']])
  })
  it('reads a last row without a line break, and trims bare cells', () => {
    expect(parseCsv(' a , b ')).toEqual([['a', 'b']])
    expect(parseCsv('')).toEqual([])
  })
  it('reads semicolon- and tab-separated files', () => {
    expect(parseCsv('a;b;"c;d"\n1;2;3')).toEqual([['a', 'b', 'c;d'], ['1', '2', '3']])
    expect(parseCsv('a\tb\n1\t2')).toEqual([['a', 'b'], ['1', '2']])
  })
  it('gives back text the export protected from running as a formula', () => {
    expect(parseCsv("'=SUM(A1),'+1,'@x,it's")).toEqual([['=SUM(A1)', '+1', '@x', "it's"]])
  })
})

describe('contacts CSV: export', () => {
  const file = contactsCsv([rosa, shop], words)
  it('starts with a BOM and headings, one row per contact, CRLF between rows', () => {
    expect(file.startsWith('﻿Name,Recipient,Kind,Favourite,Added\r\n')).toBe(true)
    expect(file.split('\r\n')).toHaveLength(4)
    expect(file).toContain(`"Rosa, ""the"" Parks",${KEY},Person,Yes,2026-03-12T09:41:00.000Z`)
  })
  it('never lets a name run as a formula, and leaves an unknown date empty', () => {
    expect(file).toContain(`"'=HYPERLINK(""x"")",${ADDRESS},BSV address,No,\r\n`)
  })
  it('names the file by network and day', () => {
    expect(contactsCsvFileName('main', new Date(2026, 2, 12))).toBe('bsv-contacts-2026-03-12.csv')
    expect(contactsCsvFileName('test', new Date(2026, 2, 12))).toBe('bsv-contacts-test-2026-03-12.csv')
  })
})

describe('contacts CSV: import', () => {
  const now = Date.UTC(2026, 5, 1)
  it('round-trips an export into an empty address book', () => {
    const plan = planContactsImport(contactsCsv([rosa, shop], words), [], check, undefined, words, now)
    expect(plan).toMatchObject({ already: 0, invalid: 0 })
    expect(plan.add).toEqual([{ ...rosa, source: 'manual' }, { ...shop, source: 'manual', addedAt: now }])
  })
  it('reads an English file in another language, by its headings in any order', () => {
    const text = `Favourite,Added,Recipient,Name\r\nyes,,${KEY2},Ana\r\n`
    expect(planContactsImport(text, [], check, undefined, spanish, now).add).toEqual([{ kind: 'identity', recipient: KEY2, name: 'Ana', favourite: true, source: 'manual', addedAt: now }])
    expect(planContactsImport(contactsCsv([rosa], spanish), [], check, undefined, spanish, now).add[0]).toMatchObject({ recipient: KEY, favourite: true })
  })
  it('reads a plain list with no headings', () => {
    expect(planContactsImport(`${KEY}\n${ADDRESS}\n`, [], check, undefined, words, now).add.map(row => row.recipient)).toEqual([KEY, ADDRESS])
    expect(planContactsImport(`Ana,${KEY}\n`, [], check, undefined, words, now).add[0]).toMatchObject({ name: 'Ana', recipient: KEY })
  })
  it('counts what is already saved (or repeated) and what isn’t valid here', () => {
    const text = [`Name,Recipient`, `Rosa,${KEY.toUpperCase()}`, `Ana,${KEY2}`, `Ana again,${KEY2}`, `Test,${TEST_ADDRESS}`, `Me,${KEY.replace('79', '78')}`, `Blank,`, `Own,${KEY2}`].join('\n')
    const own = planContactsImport(text, [rosa], check, KEY2, words, now)
    expect(own).toMatchObject({ add: [], already: 1, invalid: 6 })
    const plan = planContactsImport(text, [rosa], check, undefined, words, now)
    expect(plan.add.map(row => row.name)).toEqual(['Ana'])
    expect(plan.already).toBe(3)
    expect(plan.invalid).toBe(3)
  })
  it('keeps names tidy and refuses dates from the future', () => {
    const plan = planContactsImport(`Name,Recipient,Added\n"  Ana\n Lee ",${KEY2},2999-01-01\n`, [], check, undefined, words, now)
    expect(plan.add[0]).toMatchObject({ name: 'Ana Lee', addedAt: now })
  })
})

describe('contacts CSV: import in another language', () => {
  it('takes a first row of headings it can’t read as headings, not as a row that isn’t valid', () => {
    const french: ContactsCsvWords = { headers: ['Nom', 'Destinataire', 'Type', 'Favori', 'Ajouté'], kinds: { identity: 'Personne', address: 'Adresse BSV' }, yes: 'Oui', no: 'Non' }
    const plan = planContactsImport(contactsCsv([rosa], french), [], check, undefined, words)
    expect(plan).toMatchObject({ already: 0, invalid: 0 })
    expect(plan.add[0]).toMatchObject({ recipient: KEY, name: 'Rosa, "the" Parks', favourite: true, addedAt: rosa.addedAt })
  })
})
