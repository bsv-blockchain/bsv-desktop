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
  'copyFile.ts': 'ed21f1b7c5c5bc5cb376167dda401f1480e481d592fe0aa8a701dc09b4c38e15',
  'noise.ts': '78beca4d76c7db0cc4eff12866f93acf3d58b3cbaeed5775f7ab4f27650f51d9',
  'protocol.ts': 'b6887fd26c60441e8afd0a748395302795a117db831ca275e9b7f60324d280f5',
  'session.ts': '6ebf3f2c75b014205ad35d556c7cd58110c20eca175e23f383fc703a9204b207',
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
