/**
 * Fixes from the pages review: arrow keys on list rows that carry their own role, the clipboard
 * offer arriving after something was typed, the Activity search while the first load runs, and
 * the policy pages' language marking. No DOM test environment, so wiring is checked in source.
 */
import { describe, expect, it } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'

const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '../src/lib', file), 'utf8')

describe('roving lists', () => {
  it('move with the arrow keys on rows that have their own role (listitem), but not from a menu or slider inside a row', () => {
    const roving = read('pages/Dashboard/useRovingList.ts')
    expect(roving).toMatch(/if \(!onRow && target\.getAttribute\('role'\) && !\['button', 'link'\]\.includes\(target\.getAttribute\('role'\)!\)\) return/)
    expect(roving).not.toMatch(/\n\s+if \(target\.getAttribute\('role'\) &&/)
  })
})

describe('the clipboard offer on Send', () => {
  it('is dropped when the clipboard read finishes after something was typed', () => {
    const payments = read('pages/Dashboard/Payments/index.tsx')
    expect(payments).toMatch(/readClipboardOffer\([^\n]*\.then\(value => \{ if \(value && !recipientInput\.current\?\.value\) setClipOffer\(value\) \}\)/)
  })

  it('is cleared when the wallet, network or profile changes', () => {
    const payments = read('pages/Dashboard/Payments/index.tsx')
    expect(payments).toMatch(/setNotice\(''\); setClipOffer\(null\) \}, \[wallet, chain, activeProfile\?\.identityKey\]\)/)
  })
})

describe('Activity with a remembered search', () => {
  it('shows the loading skeleton on first load, not "No matching activity"', () => {
    const activity = read('pages/Dashboard/Activity.tsx')
    expect(activity).toMatch(/filtered\.length === 0 && search && !failed && !\(loading && !actions\.length\) \?/)
  })

  it('reads the search again when the wallet or network changes while the page is open', () => {
    const activity = read('pages/Dashboard/Activity.tsx')
    expect(activity).toMatch(/if \(searchFor !== searchKey\) \{ setSearchFor\(searchKey\); setSearchState\(readSession\(searchKey\)\) \}/)
  })
})

describe('policy pages', () => {
  it('mark only the English policy text as English, not the translated Back button', () => {
    const layout = read('pages/Policies/PolicyLayout.tsx')
    expect(layout).toMatch(/<main className=\{className\} style=\{vars\}>/)
    expect(layout).toMatch(/<div className="container" lang="en">/)
  })
})
