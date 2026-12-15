import { describe, expect, it } from 'vitest'
import { activityCsv, activityCsvFileName, csvCell, toCsv, type ActivityCsvWords } from '../src/lib/pages/Dashboard/activity/activityCsv'

const words: ActivityCsvWords = {
  headers: ['Date', 'Direction', 'Amount (sats)', 'Counterparty', 'Identity key', 'Address', 'Description', 'Status', 'Transaction ID'],
  directions: { in: 'Received', out: 'Sent', neutral: 'No amount' },
}

describe('activity CSV: cells', () => {
  it('leaves plain text and numbers alone', () => {
    expect(csvCell('Coffee')).toBe('Coffee')
    expect(csvCell(1500)).toBe('1500')
    expect(csvCell('')).toBe('')
    expect(csvCell(undefined)).toBe('')
    expect(csvCell(null)).toBe('')
    expect(csvCell(Number.NaN)).toBe('')
  })
  it('quotes commas, quotes, line breaks and edge spaces (RFC 4180), doubling quotes', () => {
    expect(csvCell('Tip, thanks')).toBe('"Tip, thanks"')
    expect(csvCell('Say "hi"')).toBe('"Say ""hi"""')
    expect(csvCell('two\nlines')).toBe('"two\nlines"')
    expect(csvCell('a\r\nb')).toBe('"a\r\nb"')
    expect(csvCell(' padded ')).toBe('" padded "')
  })
  it('neutralises text a spreadsheet would run as a formula', () => {
    expect(csvCell('=HYPERLINK("http://x","y")')).toBe(`"'=HYPERLINK(""http://x"",""y"")"`)
    expect(csvCell('+1+1')).toBe("'+1+1")
    expect(csvCell('-2+3')).toBe("'-2+3")
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)")
    expect(csvCell('\tcmd')).toBe("'\tcmd")
    expect(csvCell('＝1+1')).toBe("'＝1+1")
    expect(csvCell('a=b')).toBe('a=b')
  })
  it('keeps a negative amount a number (numbers can\'t be formulas)', () => {
    expect(csvCell(-2500)).toBe('-2500')
    expect(csvCell('-2500')).toBe("'-2500")
  })
  it('joins rows with CRLF and ends with one', () => {
    expect(toCsv([['a', 1], ['b,c', -2]])).toBe('a,1\r\n"b,c",-2\r\n')
  })
})

describe('activity CSV: the file', () => {
  it('starts with a byte order mark and the headings, then one line per action in order', () => {
    const csv = activityCsv([
      { time: Date.UTC(2026, 2, 12, 9, 41), direction: 'out', satoshis: -2500, name: 'Alice, from work', identityKey: '02' + 'a'.repeat(64), address: '', description: '=cmd|" /C calc"!A0', status: 'Waiting to confirm', txid: 'b'.repeat(64) },
      { direction: 'in', satoshis: 1500, name: '', identityKey: '', address: '1BoatSLRHtKNngkdXEeobR76b53LETtpyT', description: 'Received BSV at address', status: 'Confirmed', txid: 'c'.repeat(64) },
      { time: Date.UTC(2026, 2, 11), direction: 'neutral', satoshis: 0, name: 'Example app', identityKey: '', address: '', description: '@home', status: 'Confirmed', txid: '' },
    ], words)
    expect(csv.startsWith('﻿')).toBe(true)
    const lines = csv.slice(1).split('\r\n')
    expect(lines[0]).toBe('Date,Direction,Amount (sats),Counterparty,Identity key,Address,Description,Status,Transaction ID')
    expect(lines[1]).toBe(`2026-03-12T09:41:00.000Z,Sent,-2500,"Alice, from work",02${'a'.repeat(64)},,"'=cmd|"" /C calc""!A0",Waiting to confirm,${'b'.repeat(64)}`)
    expect(lines[2]).toBe(`,Received,1500,,,1BoatSLRHtKNngkdXEeobR76b53LETtpyT,Received BSV at address,Confirmed,${'c'.repeat(64)}`)
    expect(lines[3]).toBe("2026-03-11T00:00:00.000Z,No amount,0,Example app,,,'@home,Confirmed,")
    expect(lines[4]).toBe('')
    expect(lines).toHaveLength(5)
  })
  it('writes headings even with no rows', () => {
    expect(activityCsv([], words)).toBe('﻿' + words.headers.join(',') + '\r\n')
  })
  it('names the file by day, with the network when it isn\'t mainnet', () => {
    expect(activityCsvFileName('main', new Date(2026, 2, 5, 23, 59))).toBe('bsv-activity-2026-03-05.csv')
    expect(activityCsvFileName('test', new Date(2026, 11, 7))).toBe('bsv-activity-test-2026-12-07.csv')
  })
})
