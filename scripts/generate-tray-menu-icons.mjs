#!/usr/bin/env node
/**
 * Icons for the tray menu (macOS): the app's own Ionicons (from src/lib/components/icons), drawn
 * black on transparent as 16 pt template images (+@2x), so macOS tints them for light and dark
 * menus like CleanShot's, plus white copies for dark Windows/Linux menus. Writes
 * build/tray/menu-<name>Template(@2x).png and menu-<name>-white(@2x).png. Needs rsvg-convert
 * (brew install librsvg).
 *
 * Run: node scripts/generate-tray-menu-icons.mjs
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const iconsDir = join(root, 'src/lib/components/icons')
const source = readdirSync(iconsDir).filter(f => /^index\.tsx?$/.test(f)).map(f => readFileSync(join(iconsDir, f), 'utf8')).join('\n')

// menu name → icon component in src/lib/components/icons
const ICONS = {
  wallet: 'WalletOutlineIcon', pay: 'ArrowUpIcon', 'get-paid': 'ArrowDownIcon', people: 'PeopleOutlineIcon',
  requests: 'CashOutlineIcon', approvals: 'ShieldCheckmarkOutlineIcon', activity: 'TimeOutlineIcon', copy: 'CopyOutlineIcon',
  lock: 'LockClosedOutlineIcon', open: 'DesktopOutlineIcon', settings: 'SettingsOutlineIcon', about: 'InformationCircleOutlineIcon',
  updates: 'ArrowUpCircleOutlineIcon', quit: 'PowerOutlineIcon',
  link: 'LinkOutlineIcon', apps: 'AppsOutlineIcon', profile: 'PersonCircleOutlineIcon', mute: 'MoonOutlineIcon',
  restart: 'RefreshIcon', fingerprint: 'FingerPrintOutlineIcon', online: 'CloudOutlineIcon', offline: 'CloudOfflineOutlineIcon',
}

const tmp = mkdtempSync(join(tmpdir(), 'tray-menu-'))
for (const [name, component] of Object.entries(ICONS)) {
  const match = source.match(new RegExp(`${component} = ion\\('${component}', "((?:[^"\\\\]|\\\\.)*)"`))
  if (!match) throw new Error(`icon not found: ${component}`)
  // Black for macOS templates (and light Windows/Linux menus); white for dark Windows/Linux menus.
  for (const [colour, stem] of [['#000', `menu-${name}Template`], ['#fff', `menu-${name}-white`]]) {
    const body = JSON.parse(`"${match[1]}"`).replaceAll('currentColor', colour)
    const file = join(tmp, `${name}-${colour.slice(1)}.svg`)
    writeFileSync(file, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${body}</svg>`)
    for (const [size, suffix] of [[16, ''], [32, '@2x']]) {
      execFileSync('rsvg-convert', ['-w', String(size), '-h', String(size), '-o', join(root, 'build/tray', `${stem}${suffix}.png`), file])
    }
  }
}
console.log(`[tray-menu-icons] ${Object.keys(ICONS).length} icons written to build/tray`)
