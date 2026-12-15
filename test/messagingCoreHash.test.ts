/**
 * The Messages core is shared with the phone app (same files, copied). SHARED.sha256 lists the
 * shared files with their SHA-256, and is identical in both repos: this fails when a listed file
 * was changed here without the list (and the phone's copy) being updated.
 * Update with `node scripts/messaging-core-hash.mjs`, then copy the core to the other repo.
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'

const SHARED = ['commands', 'device', 'deviceTransport', 'emoji', 'emojiData', 'format', 'history', 'kv', 'link', 'lobby', 'mailbox', 'managedInvitations', 'messenger', 'seal', 'shelf', 'spaces', 'transcript'].map(n => `${n}.ts`)
const dir = path.resolve(__dirname, '../src/lib/services/messaging')
const hashOf = (file: string) => createHash('sha256').update(readFileSync(path.join(dir, file), 'utf8').replace(/\r\n/g, '\n')).digest('hex')
const listed = readFileSync(path.join(dir, 'SHARED.sha256'), 'utf8').trim().split('\n').map(line => { const [hash, name] = line.split(/\s+/); return { hash, name } })

describe('shared Messages core', () => {
  test('SHARED.sha256 lists exactly the shared files', () => {
    expect(listed.map(l => l.name)).toEqual(SHARED)
  })
  test.each(SHARED)('%s matches its listed hash', name => {
    expect(hashOf(name), `${name} changed: run node scripts/messaging-core-hash.mjs and copy the core to the phone app`).toBe(listed.find(l => l.name === name)?.hash)
  })
})
