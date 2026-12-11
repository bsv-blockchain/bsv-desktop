/**
 * Advanced settings: a backup storage that can't be added says why, in the sheet that stays
 * open, not only "Couldn't add backup storage" in a toast. Checked in source (no DOM env).
 */
import { describe, expect, it } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'

const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '../src/lib', file), 'utf8')

describe('adding backup storage', () => {
  const page = read('pages/Dashboard/Settings/AdvancedSettings.tsx')
  it('keeps the reason a failed add gives and shows it in the sheet', () => {
    expect(page).toMatch(/const message = e\?\.message \|\| String\(e\)\s*setAddBackupError\(UNREACHABLE_ERROR\.test\(message\) \? t\('backup_error_unreachable'\) : message\);\s*toast\.error\(t\('backup_error_add_failed'\)\)/)
    expect(page).toMatch(/\{addBackupError && <Alert severity="error"[^>]*>\{addBackupError\}<\/Alert>\}/)
  })
  it('says plainly when the server could not be reached, with the raw error only in the console', () => {
    const unreachable = new RegExp(page.match(/const UNREACHABLE_ERROR = \/(.+)\/i$/m)![1], 'i')
    expect(unreachable.test('Network error while sending authenticated request to https://bogus.invalid/.well-known/auth: Failed to fetch')).toBe(true)
    expect(unreachable.test('Storage provider rejected the identity key')).toBe(false)
    expect(page).toMatch(/console\.error\('\[AdvancedSettings\] Add backup failed:', e\);\s*\/\/ A transport failure/)
  })
  it('clears the reason when the URL changes, a new add starts, or the sheet closes', () => {
    expect(page).toMatch(/onChange=\{\(e\) => \{ setNewBackupUrl\(e\.target\.value\); setAddBackupError\(''\) \}\}/)
    expect(page).toMatch(/let release: \(\(\) => void\) \| undefined\s*setAddBackupError\(''\)/)
    expect(page).toMatch(/onClose=\{\(\) => \{ setShowBackupDialog\(false\); setAddBackupError\(''\) \}\}/)
  })
})
