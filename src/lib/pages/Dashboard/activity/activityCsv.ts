/**
 * Activity as a CSV file (Export CSV on the Activity screen): one row per action, in the list's
 * order, with the columns a spreadsheet or an accountant needs. Kept pure so it can be tested.
 *
 *   Date            ISO 8601 in UTC ("2026-03-12T09:41:00.000Z"), empty when the wallet has no time
 *   Direction       Received / Sent / No amount, in the app's language
 *   Amount (sats)   signed: positive in, negative out
 *   Counterparty    a saved contact's or a connected app's name
 *   Identity key    the other side's identity key, when known
 *   Address         the BSV address paid or paid from, when known
 *   Description     in plain words, as the list shows it
 *   Status          as the list shows it ("Waiting to confirm")
 *   Transaction ID
 *
 * Cells follow RFC 4180 (quoted when they hold a comma, a quote or a line break; quotes doubled;
 * CRLF between rows), and the file starts with a byte order mark so Excel reads it as UTF-8.
 * A text cell that a spreadsheet would run as a formula (one starting with = + - @, a tab or a
 * carriage return) is prefixed with ' so it is shown, never run. Amounts are written as numbers,
 * which can't be formulas, so a negative amount stays a number.
 */
import type { ActivityDirection } from './activityModel'

export interface ActivityCsvRow {
  /** ms since the epoch, or undefined when the wallet has no time for it */
  time?: number
  direction: ActivityDirection
  satoshis: number
  name: string
  identityKey: string
  address: string
  description: string
  status: string
  txid: string
}

/** The column headings and direction words, in the app's language. */
export interface ActivityCsvWords {
  headers: [date: string, direction: string, amount: string, counterparty: string, identityKey: string, address: string, description: string, status: string, txid: string]
  directions: Record<ActivityDirection, string>
}

/** A character a spreadsheet takes as the start of a formula (with their full-width forms). */
const FORMULA_START = /^[=+\-@\t\r＝＋－＠]/

/** One cell: neutralised if it could run as a formula, then quoted if it needs to be. */
export function csvCell(value: string | number | null | undefined): string {
  let text: string
  if (typeof value === 'number') text = Number.isFinite(value) ? String(value) : ''
  else {
    text = String(value ?? '')
    if (FORMULA_START.test(text)) text = `'${text}`
  }
  return /[",\r\n]/.test(text) || /^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** Rows of cells as CSV text: CRLF between rows, and one at the end. */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  return rows.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

/** The whole file: a byte order mark, the headings, then one line per action. */
export function activityCsv(rows: ActivityCsvRow[], words: ActivityCsvWords): string {
  return '﻿' + toCsv([
    words.headers,
    ...rows.map(row => [
      row.time === undefined || !Number.isFinite(row.time) ? '' : new Date(row.time).toISOString(),
      words.directions[row.direction],
      row.satoshis,
      row.name,
      row.identityKey,
      row.address,
      row.description,
      row.status,
      row.txid,
    ]),
  ])
}

/** "bsv-activity-2026-03-12.csv"; on another network its name goes in ("bsv-activity-test-2026-03-12.csv"). */
export function activityCsvFileName(chain: string, now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  const network = chain && chain !== 'main' ? `${chain.replace(/[^a-z0-9]+/gi, '').toLowerCase()}-` : ''
  return `bsv-activity-${network}${day}.csv`
}

/**
 * CSV text as rows of cells (RFC 4180): quoted fields may hold commas, doubled quotes and line
 * breaks; rows end with CRLF, LF or CR; a leading byte order mark is dropped; blank lines are
 * skipped. A cell this file neutralised on the way out (' before = + - @) gets its text back.
 * Also reads semicolon- or tab-separated files (what some spreadsheets save) when the first line
 * has more of those than commas, outside quotes.
 */
export function parseCsv(text: string): string[][] {
  const source = text.replace(/^﻿/, '')
  const delimiter = guessDelimiter(source)
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false, wasQuoted = false
  const endCell = () => { row.push(wasQuoted ? cell : restoreCell(cell)); cell = ''; wasQuoted = false }
  const endRow = () => { endCell(); if (row.some(value => value.trim() !== '')) rows.push(row); row = [] }
  for (let i = 0; i < source.length; i++) {
    const char = source[i]
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') { cell += '"'; i++ } else quoted = false
      } else cell += char
    } else if (char === '"' && cell.trim() === '') { cell = ''; quoted = true; wasQuoted = true }
    else if (char === delimiter) endCell()
    else if (char === '\r' || char === '\n') { if (char === '\r' && source[i + 1] === '\n') i++; endRow() }
    else cell += char
  }
  if (cell !== '' || row.length) endRow()
  return rows.map(cells => cells.map(value => value.startsWith("'") && FORMULA_START.test(value.slice(1)) ? value.slice(1) : value))
}

/** A bare cell, trimmed of the spaces around it. */
const restoreCell = (cell: string) => cell.trim()

function guessDelimiter(text: string): ',' | ';' | '\t' {
  let line = '', quoted = false
  for (const char of text) {
    if (char === '"') quoted = !quoted
    else if (!quoted && (char === '\n' || char === '\r')) break
    else if (!quoted) line += char
  }
  const count = (mark: string) => line.split(mark).length - 1
  const commas = count(','), semicolons = count(';'), tabs = count('\t')
  return tabs > commas && tabs >= semicolons ? '\t' : semicolons > commas ? ';' : ','
}
