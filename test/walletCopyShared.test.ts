/**
 * The wallet copy protocol files are shared, byte for byte, with the phone app (bsv-browser,
 * utils/walletCopy/). Their SHA-256 is pinned here and in bsv-browser's __tests__/walletCopy.test.ts:
 * change both, or neither, until they move into one shared package.
 */
import { describe, expect, it } from 'vitest'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export const SHARED_FILES: Record<string, string> = {
  'noise.ts': '78beca4d76c7db0cc4eff12866f93acf3d58b3cbaeed5775f7ab4f27650f51d9',
  'protocol.ts': '64c205ed77db662cfb9e2dc55d0080b61c4892f098389e182a967e740ea44ffe',
  'session.ts': '94e3df2480735d5e08b5589a48c1de05af6b6d061da67c2af689938385c6c9ed',
  'suite.ts': 'a7f3eb35db3bbc71584509f234d64bca4b02da259c47f1d0493b448e8548aed0',
}

describe('wallet copy: files shared with the phone app', () => {
  it('match the pinned bytes', () => {
    for (const [file, sum] of Object.entries(SHARED_FILES)) {
      const bytes = fs.readFileSync(path.join(__dirname, '../src/lib/services/walletCopy', file))
      expect([file, crypto.createHash('sha256').update(bytes).digest('hex')]).toEqual([file, sum])
    }
  })
})
