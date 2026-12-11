/**
 * The one-time offer to move an older BSV-Desktop.app to the Trash (electron/oldAppCopy.ts).
 */
import { describe, expect, it, vi } from 'vitest'
import { bundleOf, compareVersions, findOldCopies, offerToTrashOldCopies, plistString, OFFER_STATE_FILE, type OldCopyDeps } from '../electron/oldAppCopy'

const plist = (id: string, version: string) => `<?xml version="1.0"?><plist><dict>
  <key>CFBundleIdentifier</key>
  <string>${id}</string>
  <key>CFBundleShortVersionString</key>
  <string>${version}</string>
</dict></plist>`

const OLD = '/Applications/BSV-Desktop.app'
const HOME_OLD = '/Users/me/Applications/BSV-Desktop.app'

function deps (over: Partial<OldCopyDeps> & { files?: Record<string, string> } = {}) {
  const files: Record<string, string> = {
    [OLD]: '',
    [`${OLD}/Contents/Info.plist`]: plist('com.bsvblockchain.bsvdesktop', '3.3.1'),
    ...over.files,
  }
  const d: OldCopyDeps & { files: Record<string, string> } = {
    files,
    platform: 'darwin',
    isPackaged: true,
    version: '4.0.0',
    exePath: '/Applications/BSV Browser.app/Contents/MacOS/BSV Browser',
    homeDir: '/Users/me',
    userDataDir: '/Users/me/Library/Application Support/bsv-desktop-electron',
    exists: file => file in files,
    readText: file => { if (!(file in files)) throw new Error('ENOENT'); return files[file] },
    writeText: (file, text) => { files[file] = text },
    trash: vi.fn(async () => {}),
    ask: vi.fn(async () => true),
    tellMoveFailed: vi.fn(async () => {}),
    ...over,
  }
  return d
}

describe('helpers', () => {
  it('finds the bundle of the running executable', () => {
    expect(bundleOf('/Applications/BSV Browser.app/Contents/MacOS/BSV Browser')).toBe('/Applications/BSV Browser.app')
  })
  it('reads string values from an XML Info.plist', () => {
    const xml = plist('com.bsvblockchain.bsvdesktop', '3.3.1')
    expect(plistString(xml, 'CFBundleIdentifier')).toBe('com.bsvblockchain.bsvdesktop')
    expect(plistString(xml, 'CFBundleShortVersionString')).toBe('3.3.1')
    expect(plistString(xml, 'CFBundleName')).toBeUndefined()
  })
  it('compares dotted versions as numbers', () => {
    expect(compareVersions('3.3.1', '4.0.0')).toBe(-1)
    expect(compareVersions('3.10.0', '3.9.9')).toBe(1)
    expect(compareVersions('4.0.0', '4.0.0-beta.1')).toBe(0)
    expect(compareVersions('4.0', '4.0.0')).toBe(0)
  })
})

describe('which old copies are offered', () => {
  it('offers an older BSV-Desktop.app with this bundle ID, in /Applications and ~/Applications', () => {
    const d = deps({ files: { [HOME_OLD]: '', [`${HOME_OLD}/Contents/Info.plist`]: plist('com.bsvblockchain.bsvdesktop', '3.2.0') } })
    expect(findOldCopies(d)).toEqual([OLD, HOME_OLD])
  })

  it('offers nothing off macOS, in dev runs, or when Homebrew installed the app', () => {
    expect(findOldCopies(deps({ platform: 'win32' }))).toEqual([])
    expect(findOldCopies(deps({ isPackaged: false }))).toEqual([])
    expect(findOldCopies(deps({ files: { '/opt/homebrew/Caskroom/bsv-desktop': '' } }))).toEqual([])
  })

  it('offers nothing unless this app runs from /Applications or ~/Applications', () => {
    // From the mounted disk image, Downloads or an App Translocation copy, the old one may be the only install.
    expect(findOldCopies(deps({ exePath: '/Volumes/BSV Browser/BSV Browser.app/Contents/MacOS/BSV Browser' }))).toEqual([])
    expect(findOldCopies(deps({ exePath: '/Users/me/Downloads/BSV Browser.app/Contents/MacOS/BSV Browser' }))).toEqual([])
    expect(findOldCopies(deps({ exePath: '/private/var/folders/xy/T/AppTranslocation/1234/d/BSV Browser.app/Contents/MacOS/BSV Browser' }))).toEqual([])
    expect(findOldCopies(deps({ exePath: '/Users/me/Applications/BSV Browser.app/Contents/MacOS/BSV Browser' }))).toEqual([OLD])
  })

  it('never offers the running app (an install that updated itself in place)', () => {
    expect(findOldCopies(deps({ exePath: `${OLD}/Contents/MacOS/BSV-Desktop` }))).toEqual([])
  })

  it('skips a copy that is not older, is another app, or cannot be read', () => {
    expect(findOldCopies(deps({ files: { [`${OLD}/Contents/Info.plist`]: plist('com.bsvblockchain.bsvdesktop', '4.0.0') } }))).toEqual([])
    expect(findOldCopies(deps({ files: { [`${OLD}/Contents/Info.plist`]: plist('com.example.other', '1.0.0') } }))).toEqual([])
    expect(findOldCopies(deps({ files: { [`${OLD}/Contents/Info.plist`]: 'bplist00 binary' } }))).toEqual([])
  })
})

describe('the offer', () => {
  it('moves the old copy to the Trash when the person says yes', async () => {
    const d = deps()
    expect(await offerToTrashOldCopies(d)).toEqual([{ copy: OLD, outcome: 'trashed' }])
    expect(d.trash).toHaveBeenCalledWith(OLD)
  })

  it('remembers a copy the person keeps, and never asks about it again', async () => {
    const d = deps({ ask: vi.fn(async () => false) })
    expect(await offerToTrashOldCopies(d)).toEqual([{ copy: OLD, outcome: 'kept' }])
    expect(d.trash).not.toHaveBeenCalled()
    expect(JSON.parse(d.files[`${d.userDataDir}/${OFFER_STATE_FILE}`])).toEqual({ kept: [OLD] })
    expect(findOldCopies(d)).toEqual([])
  })

  it('says so when the move fails, and asks again next time', async () => {
    const d = deps({ trash: vi.fn(async () => { throw new Error('EPERM') }) })
    expect(await offerToTrashOldCopies(d)).toEqual([{ copy: OLD, outcome: 'failed' }])
    expect(d.tellMoveFailed).toHaveBeenCalledWith(OLD)
    expect(findOldCopies(d)).toEqual([OLD])
  })

  it('never throws, and asks nothing when there is nothing to offer', async () => {
    const d = deps({ exists: () => { throw new Error('boom') } })
    await expect(offerToTrashOldCopies(d)).resolves.toEqual([])
    expect(d.ask).not.toHaveBeenCalled()
  })
})
