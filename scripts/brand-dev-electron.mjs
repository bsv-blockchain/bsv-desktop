#!/usr/bin/env node
/**
 * Dev runs (`electron .`) borrow Electron's own app bundle from node_modules, so macOS shows its
 * name ("Electron") and icon in the Dock, Cmd+Tab and the menu bar. This renames that local copy to
 * BSV Browser and gives it our icon, then re-signs it ad hoc (its signature covers Info.plist, and
 * Apple silicon won't launch a bundle whose signature no longer matches).
 *
 * Only touches node_modules/electron/dist/Electron.app on macOS; packaged builds take their name
 * and icon from electron-builder. Safe to run repeatedly. Runs after `npm install` and before
 * `npm run dev:electron`.
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const NAME = 'BSV Browser'
if (process.platform !== 'darwin') process.exit(0)

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const app = join(root, 'node_modules/electron/dist/Electron.app')
const plist = join(app, 'Contents/Info.plist')
if (!existsSync(plist)) process.exit(0)

const read = key => { try { return execFileSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, plist], { encoding: 'utf8' }).trim() } catch { return '' } }
const set = (key, value) => {
  try { execFileSync('/usr/libexec/PlistBuddy', ['-c', `Set :${key} ${value}`, plist]) }
  catch { execFileSync('/usr/libexec/PlistBuddy', ['-c', `Add :${key} string ${value}`, plist]) }
}

// Cosmetic, dev only: a failure here must never fail `npm install` or `npm run dev:electron`.
try {
  let changed = false
  for (const key of ['CFBundleName', 'CFBundleDisplayName']) {
    if (read(key) !== NAME) { set(key, NAME); changed = true }
  }
  // The icon the bundle shows before the app sets its own Dock icon (and in Cmd+Tab).
  const icon = join(root, 'build/icon.icns')
  const bundleIcon = join(app, 'Contents/Resources', read('CFBundleIconFile') || 'electron.icns')
  if (existsSync(icon)) {
    const same = existsSync(bundleIcon) && execFileSync('shasum', [icon], { encoding: 'utf8' }).split(' ')[0] === execFileSync('shasum', [bundleIcon], { encoding: 'utf8' }).split(' ')[0]
    if (!same) { copyFileSync(icon, bundleIcon); changed = true }
  }

  if (changed) {
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'ignore' })
    // Have Finder / the Dock pick up the new name and icon.
    try { execFileSync('touch', [app]) } catch { /* cosmetic */ }
    console.log(`[brand-dev-electron] dev Electron.app now shows as "${NAME}"`)
  }
} catch (error) {
  console.warn(`[brand-dev-electron] skipped (the dev app keeps Electron's name or icon): ${error?.message || error}`)
}
