import { describe, expect, it } from 'vitest'
import { metadataIssueDate, parseIssueDate } from '../src/lib/pages/Dashboard/Collectibles/issuedAt'

describe('collectible issue date', () => {
  it('reads ISO dates and Unix time in seconds or milliseconds', () => {
    expect(parseIssueDate('2026-12-01T10:00:00Z')).toBe(Date.UTC(2026, 11, 1, 10))
    expect(parseIssueDate('1764583200')).toBe(1764583200000)
    expect(parseIssueDate('1764583200000')).toBe(1764583200000)
  })
  it('ignores numbers and words that are not dates', () => {
    expect(parseIssueDate('15')).toBeUndefined()
    expect(parseIssueDate('Door 1')).toBeUndefined()
    expect(parseIssueDate(undefined)).toBeUndefined()
  })
  it('finds a date in the metadata whatever the key case, and none when there is none', () => {
    expect(metadataIssueDate({ MintedAt: '2026-12-01' })).toBe(Date.UTC(2026, 11, 1))
    expect(metadataIssueDate({ edition: '15', door: '1' })).toBeUndefined()
  })
})
