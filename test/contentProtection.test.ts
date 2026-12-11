/**
 * Screen-capture protection while secrets are on screen (src/lib/utils/contentProtection.ts):
 * one shared count, so one screen closing never turns it off while another still shows secrets.
 */
import { describe, expect, it, vi } from 'vitest'
import { createContentProtection } from '../src/lib/utils/contentProtection'

describe('content protection holds', () => {
  it('turns on with the first hold and off only after the last release', () => {
    const set = vi.fn()
    const hold = createContentProtection(set)
    const backupCheck = hold()
    const printKit = hold()
    expect(set.mock.calls).toEqual([[true]])
    printKit()
    expect(set.mock.calls).toEqual([[true]])
    backupCheck()
    expect(set.mock.calls).toEqual([[true], [false]])
  })

  it('ignores a second release of the same hold', () => {
    const set = vi.fn()
    const hold = createContentProtection(set)
    const first = hold()
    const second = hold()
    first()
    first()
    expect(set.mock.calls).toEqual([[true]])
    second()
    expect(set.mock.calls).toEqual([[true], [false]])
  })

  it('survives a main process that is missing or fails', () => {
    const hold = createContentProtection(() => Promise.reject(new Error('no window')))
    expect(() => hold()()).not.toThrow()
    const throwing = createContentProtection(() => { throw new Error('no bridge') })
    expect(() => throwing()()).not.toThrow()
  })
})
