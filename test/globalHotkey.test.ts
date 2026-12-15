/**
 * The shortcut that opens the tray menu (electron/globalHotkey.ts): off by default, saved in the
 * tray settings file next to the tray's own keys, and a shortcut another app has is refused
 * without losing the one that worked.
 */
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createHotkeyController, hotkeyChoices, registerHotkeyIpc, SETTINGS_KEY } from '../electron/globalHotkey'

let dir: string
let file: string

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hotkey-'))
  file = path.join(dir, 'tray-settings.json')
})
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }) })

function shortcuts(taken: string[] = []) {
  const live = new Map<string, () => void>()
  return {
    live,
    register: vi.fn((accelerator: string, cb: () => void) => {
      if (taken.includes(accelerator)) return false
      live.set(accelerator, cb)
      return true
    }),
    unregister: vi.fn((accelerator: string) => { live.delete(accelerator) }),
  }
}

describe('choices', () => {
  test('macOS avoids Spotlight, Raycast/Alfred and 1Password Quick Access', () => {
    const accelerators = hotkeyChoices('darwin').map(c => c.accelerator)
    expect(accelerators).toEqual([null, 'Control+Alt+B', 'Control+Alt+W', 'Control+Shift+Command+B'])
    for (const clash of ['Command+Space', 'Alt+Space', 'Shift+Command+Space', 'Control+Space']) expect(accelerators).not.toContain(clash)
  })
  test('Windows and Linux never use bare Ctrl+Alt (AltGr on European keyboards)', () => {
    for (const platform of ['win32', 'linux'] as const) {
      for (const choice of hotkeyChoices(platform)) {
        if (!choice.accelerator) continue
        expect(/^Control\+Alt\+/.test(choice.accelerator)).toBe(false)
      }
    }
    expect(hotkeyChoices('win32')[3].label).toBe('Win+Shift+B')
    expect(hotkeyChoices('linux')[3].label).toBe('Super+Shift+B')
  })
})

describe('controller', () => {
  test('off by default: nothing registered', () => {
    const gs = shortcuts()
    const c = createHotkeyController({ platform: 'darwin', globalShortcut: gs, settingsFile: file, onTrigger: vi.fn() })
    expect(c.start()).toMatchObject({ choice: 'off', error: null })
    expect(gs.register).not.toHaveBeenCalled()
  })

  test('a choice registers, triggers the menu and is saved beside the tray keys', () => {
    fs.writeFileSync(file, JSON.stringify({ keepInDock: true, closeNoticeShown: true }))
    const gs = shortcuts()
    const onTrigger = vi.fn()
    const c = createHotkeyController({ platform: 'darwin', globalShortcut: gs, settingsFile: file, onTrigger })
    c.start()
    expect(c.set('letter-b')).toMatchObject({ ok: true, choice: 'letter-b', error: null })
    gs.live.get('Control+Alt+B')!()
    expect(onTrigger).toHaveBeenCalledTimes(1)
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ keepInDock: true, closeNoticeShown: true, [SETTINGS_KEY]: 'letter-b' })

    // The next start registers it again.
    const gs2 = shortcuts()
    const c2 = createHotkeyController({ platform: 'darwin', globalShortcut: gs2, settingsFile: file, onTrigger })
    expect(c2.start()).toMatchObject({ choice: 'letter-b', error: null })
    expect(gs2.register).toHaveBeenCalledWith('Control+Alt+B', expect.any(Function))
  })

  test('switching releases the old keys; off releases everything; stop unregisters on quit', () => {
    const gs = shortcuts()
    const c = createHotkeyController({ platform: 'win32', globalShortcut: gs, settingsFile: file, onTrigger: vi.fn() })
    c.start()
    c.set('letter-b')
    c.set('letter-w')
    expect(gs.unregister).toHaveBeenCalledWith('Control+Shift+Alt+B')
    expect([...gs.live.keys()]).toEqual(['Control+Shift+Alt+W'])
    c.set('off')
    expect(gs.live.size).toBe(0)
    c.set('extra-b')
    c.stop()
    expect(gs.live.size).toBe(0)
  })

  test('keys another app has: refused, the old shortcut stays and is not overwritten on disk', () => {
    const gs = shortcuts(['Control+Alt+W'])
    const c = createHotkeyController({ platform: 'darwin', globalShortcut: gs, settingsFile: file, onTrigger: vi.fn() })
    c.start()
    c.set('letter-b')
    const result = c.set('letter-w')
    expect(result).toMatchObject({ ok: false, choice: 'letter-b', error: 'taken' })
    expect([...gs.live.keys()]).toEqual(['Control+Alt+B'])
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))[SETTINGS_KEY]).toBe('letter-b')
  })

  test('a saved shortcut taken at startup is reported, and register throwing counts as taken', () => {
    fs.writeFileSync(file, JSON.stringify({ [SETTINGS_KEY]: 'extra-b' }))
    const gs = { register: vi.fn(() => { throw new Error('boom') }), unregister: vi.fn() }
    const c = createHotkeyController({ platform: 'linux', globalShortcut: gs as any, settingsFile: file, onTrigger: vi.fn() })
    expect(c.start()).toMatchObject({ choice: 'extra-b', error: 'taken' })
  })

  test('a corrupt or unknown saved value means off', () => {
    fs.writeFileSync(file, JSON.stringify({ [SETTINGS_KEY]: 'Command+Space' }))
    const gs = shortcuts()
    const c = createHotkeyController({ platform: 'darwin', globalShortcut: gs, settingsFile: file, onTrigger: vi.fn() })
    expect(c.start().choice).toBe('off')
    expect(gs.register).not.toHaveBeenCalled()
  })
})

describe('IPC', () => {
  test('only the main window, only known choices', () => {
    const handlers = new Map<string, (event: any, ...args: any[]) => unknown>()
    const ipcMain = { handle: (channel: string, fn: any) => { handlers.set(channel, fn) } }
    const mainFrame = {}
    const webContents = { mainFrame }
    const win = { webContents, isDestroyed: () => false }
    const c = createHotkeyController({ platform: 'darwin', globalShortcut: shortcuts(), settingsFile: file, onTrigger: vi.fn() })
    c.start()
    registerHotkeyIpc({ ipcMain: ipcMain as any, controller: c, getMainWindow: () => win as any })
    const trusted = { sender: webContents, senderFrame: mainFrame }
    expect(handlers.get('hotkey:get')!(trusted)).toMatchObject({ choice: 'off' })
    expect(handlers.get('hotkey:set')!(trusted, 'letter-w')).toMatchObject({ ok: true, choice: 'letter-w' })
    expect(() => handlers.get('hotkey:set')!(trusted, 'Command+Q')).toThrow()
    expect(() => handlers.get('hotkey:set')!({ sender: {}, senderFrame: {} }, 'off')).toThrow(/Untrusted/)
  })
})
