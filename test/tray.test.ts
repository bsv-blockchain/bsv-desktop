import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

// A stand-in Electron: the tray records its menu (the template itself) and icon; IPC handlers are kept to call.
const h = vi.hoisted(() => ({
  userData: '',
  tray: null as any,
  on: new Map<string, (...args: any[]) => any>(),
  handle: new Map<string, (...args: any[]) => any>(),
  clipboard: [] as string[],
}))
vi.mock('electron', () => {
  class Tray {
    menu: any[] = []; image: any; tip = ''
    constructor(image: any) { this.image = image; h.tray = this }
    setToolTip(tip: string) { this.tip = tip }
    setContextMenu(menu: any[]) { this.menu = menu }
    setImage(image: any) { this.image = image }
    title = ''
    setTitle(title: string) { this.title = title }
    isDestroyed() { return false }
    on() {}
  }
  return {
    app: { getPath: () => h.userData, on: () => {}, quit: vi.fn(), dock: { hide: vi.fn(), show: vi.fn(async () => {}), isVisible: () => true },
      getLoginItemSettings: () => ({ openAtLogin: false }), setLoginItemSettings: vi.fn(), isPackaged: false },
    Tray,
    Menu: { buildFromTemplate: (template: any[]) => template },
    nativeImage: { createFromPath: (path: string) => ({ path, setTemplateImage() {}, addRepresentation() {}, isEmpty: () => false }) },
    Notification: class { static isSupported() { return false } show() {} },
    ipcMain: { on: (channel: string, fn: any) => h.on.set(channel, fn), handle: (channel: string, fn: any) => h.handle.set(channel, fn) },
    clipboard: { writeText: (text: string) => h.clipboard.push(text) },
    systemPreferences: { getAnimationSettings: () => ({ prefersReducedMotion: false }) },
    nativeTheme: { shouldUseDarkColors: false, on: () => {} },
    BrowserWindow: class {},
  }
})

const KEY = '02' + 'ab'.repeat(32)
const labels = () => (h.tray.menu as any[]).filter(item => item.label).map(item => item.label as string)
/** an item's whole text: its label and (macOS) sublabel */
const text = (entry: any) => [entry.label, entry.sublabel].filter(Boolean).join(' | ')
const item = (label: string) => (h.tray.menu as any[]).find(entry => entry.label === label)

async function setup() {
  vi.resetModules()
  h.userData = mkdtempSync(join(tmpdir(), 'tray-test-'))
  h.on.clear(); h.handle.clear()
  const webContents = { send: vi.fn() }
  const win = { webContents, isMinimized: () => false, isVisible: () => true, show: vi.fn(), hide: vi.fn(), focus: vi.fn(), on: vi.fn() }
  const tray = await import('../electron/tray')
  tray.createTray({ getMainWindow: () => win as any })
  const update = async (state: unknown, sender: unknown = webContents) => { h.on.get('tray:update')!({ sender }, state); await vi.advanceTimersByTimeAsync(100) }
  return { tray, win, webContents, update }
}

describe('tray menu', () => {
  beforeEach(() => { vi.useFakeTimers() })

  it('offers only to unlock while the wallet is locked, and always to quit', async () => {
    await setup()
    expect(labels()).toContain('Wallet locked')
    expect(labels().some(label => label.startsWith('Unlock'))).toBe(true)
    expect(labels()).toContain('Start with your computer')
    expect(labels().some(label => label.startsWith('Quit'))).toBe(true)
    expect(labels().some(label => label.startsWith('Pay'))).toBe(false)
  })

  it('shows the balance, people to pay and what is waiting, with the badge icon', async () => {
    const { update, webContents } = await setup()
    await update({ unlocked: true, walletName: 'Savings', network: 'main', balance: '12,345 sats', balanceOther: '≈ $1.23', requests: 2, approvals: 1, identityKey: KEY,
      people: [{ name: 'Alice', recipient: KEY }] })
    const top = text((h.tray.menu as any[])[0])
    expect(top).toContain('12,345 sats')
    expect(top).toContain('≈ $1.23 · Savings')
    expect(labels()).toContain('Payment requests (2)')
    expect(labels()).toContain('Waiting for your approval (1)')
    expect(String(h.tray.image.path)).toMatch(/[Bb]adge/)
    expect(h.tray.tip).toContain('Payment requests: 2, Approvals waiting: 1')
    if (process.platform === 'darwin') expect(h.tray.title).toBe(' 3')
    // Paying a person opens Pay with them filled in.
    expect(item('Pay…').accelerator).toBe('CmdOrCtrl+N')
    expect(item('Pay…').registerAccelerator).toBe(false)
    const again = item('Pay again')
    expect(again.submenu.map((entry: any) => entry.label)).toEqual(['Alice'])
    again.submenu[0].click()
    expect(webContents.send).toHaveBeenCalledWith('tray:navigate', `/dashboard/payments?tab=send&to=${KEY}`)
    item('Copy identity key').click()
    expect(h.clipboard).toContain(KEY)
  })

  it('keeps the balance out of the menu and tooltip while it is hidden, and names a test network', async () => {
    const { update } = await setup()
    await update({ unlocked: true, walletName: 'Main', network: 'test', balance: '500 sats', hidden: true })
    const top = text((h.tray.menu as any[])[0])
    expect(top).toContain('Balance hidden')
    expect(top).toContain('Main · Testnet')
    expect(top).not.toContain('500')
    expect(h.tray.tip).not.toContain('500')
    expect(String(h.tray.image.path)).not.toMatch(/[Bb]adge/)
  })

  it('ignores updates from anything but the main window, and drops a malformed identity key', async () => {
    const { update } = await setup()
    await update({ unlocked: true, balance: '1 sat' }, { other: true })
    expect(labels()).toContain('Wallet locked')
    await update({ unlocked: true, balance: '1 sat', identityKey: 'not-a-key' })
    expect(labels()).not.toContain('Copy identity key')
  })

  it('turns the icon only for work that takes a while, then shows the check briefly', async () => {
    const { webContents } = await setup()
    const busy = async (value: boolean, ms = 0) => { h.on.get('tray:busy')!({ sender: webContents }, value); await vi.advanceTimersByTimeAsync(ms) }
    const icon = () => String(h.tray.image.path)
    // A quick refresh: no turning, no check.
    await busy(true, 200)
    await busy(false, 50)
    expect(icon()).toMatch(/trayTemplate|tray-\d+\.png$/)
    // Longer work: the mark turns through its frames…
    await busy(true, 450)
    const first = icon()
    expect(first).toMatch(/[Ss]pin/)
    await vi.advanceTimersByTimeAsync(100)
    expect(icon()).not.toBe(first)
    // …then the check, then back to the usual mark.
    await busy(false)
    expect(icon()).toMatch(/[Dd]one/)
    await vi.advanceTimersByTimeAsync(1600)
    expect(icon()).toMatch(/trayTemplate|tray-\d+\.png$/)
  })

  it('uses the labels the page sends, filling in counts', async () => {
    const { update, webContents } = await setup()
    h.on.get('tray:labels')!({ sender: webContents }, { tray_pay: 'Betalen…', tray_requests: 'Betaalverzoeken ({{count}})', evil: 'x' })
    await update({ unlocked: true, balance: '1 sat', requests: 3 })
    expect(labels()).toContain('Betalen…')
    expect(labels()).toContain('Betaalverzoeken (3)')
    expect(labels()).toContain('Activity')
  })

  it('ignores busy reports from anything but the main window', async () => {
    await setup()
    h.on.get('tray:busy')!({ sender: { other: true } }, true)
    await vi.advanceTimersByTimeAsync(600)
    expect(String(h.tray.image.path)).not.toMatch(/[Ss]pin/)
  })

  it('hides the window on close instead of quitting, until a real quit', async () => {
    const { tray, win } = await setup()
    const listeners: Record<string, (event: any) => void> = {}
    const closable = { ...win, on: (name: string, fn: any) => { listeners[name] = fn } }
    tray.keepRunningOnClose(closable as any)
    const first = { preventDefault: vi.fn() }
    listeners.close(first)
    expect(first.preventDefault).toHaveBeenCalled()
    expect(win.hide).toHaveBeenCalled()
    tray.markQuitting()
    const second = { preventDefault: vi.fn() }
    listeners.close(second)
    expect(second.preventDefault).not.toHaveBeenCalled()
  })
})
