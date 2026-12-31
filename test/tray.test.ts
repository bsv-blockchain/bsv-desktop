import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { runInNewContext } from 'node:vm'

// A stand-in Electron: the tray records its menu (the template itself) and icon; IPC handlers are kept to call.
const h = vi.hoisted(() => ({
  userData: '',
  tray: null as any,
  on: new Map<string, (...args: any[]) => any>(),
  handle: new Map<string, (...args: any[]) => any>(),
  clipboard: [] as string[],
  opened: [] as string[],
  dockMenu: null as any,
  userTasks: null as any,
  paused: false,
  pausedListeners: [] as ((paused: boolean) => void)[],
  canUnlock: false,
  unlockResult: false,
  unlockCalls: 0,
  popups: 0,
}))
vi.mock('../electron/bridgeControl', () => ({
  isBridgePaused: () => h.paused,
  setBridgePaused: (paused: boolean) => { h.paused = paused; h.pausedListeners.forEach(fn => fn(paused)) },
  onBridgePausedChange: (fn: (paused: boolean) => void) => { h.pausedListeners.push(fn); return () => {} },
}))
vi.mock('../electron/trayUnlock', () => ({
  canUnlockFromTray: async () => h.canUnlock,
  unlockFromTray: async () => { h.unlockCalls++; return h.unlockResult },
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
    popUpContextMenu() { h.popups++ }
  }
  return {
    app: { getPath: () => h.userData, on: () => {}, quit: vi.fn(), dock: { hide: vi.fn(), show: vi.fn(async () => {}), isVisible: () => true, setMenu: (menu: any) => { h.dockMenu = menu } },
      getLoginItemSettings: () => ({ openAtLogin: false }), setLoginItemSettings: vi.fn(), isPackaged: false, getLocale: () => 'en-GB', getVersion: () => '2.0.0',
      setUserTasks: (tasks: any) => { h.userTasks = tasks; return true } },
    shell: { openExternal: async (url: string) => { h.opened.push(url) } },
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

async function setup(options: Record<string, unknown> = {}) {
  vi.resetModules()
  h.paused = false; h.pausedListeners = []; h.canUnlock = false; h.unlockResult = false; h.unlockCalls = 0; h.opened = []; h.popups = 0
  h.userData = mkdtempSync(join(tmpdir(), 'tray-test-'))
  h.on.clear(); h.handle.clear()
  const webContents = { send: vi.fn(), mainFrame: {} }
  const win = { webContents, isDestroyed: () => false, isMinimized: () => false, isVisible: () => true, show: vi.fn(), hide: vi.fn(), focus: vi.fn(), on: vi.fn() }
  const tray = await import('../electron/tray')
  tray.createTray({ getMainWindow: () => win as any, ...options })
  await vi.advanceTimersByTimeAsync(100)
  const update = async (state: unknown, sender: unknown = webContents) => { h.on.get('tray:update')!({ sender }, state); await vi.advanceTimersByTimeAsync(100) }
  return { tray, win, webContents, update }
}

describe('manual update checks', () => {
  it.each([
    ['older release', '1.9.9', false],
    ['same release', '2.0.0', false],
    ['newer release outside this rollout', '2.1.0', false],
    ['available release', '2.1.0', true],
  ] as const)('respects updater eligibility for %s', async (_, version, isUpdateAvailable) => {
    const updateInfo = { version }
    const autoUpdater = { checkForUpdates: async () => ({ isUpdateAvailable, updateInfo }) }
    const modules = {
      'electron-updater': { autoUpdater },
      'electron-log': { info() {}, transports: { file: {} } },
      '../package.json': { version: '2.0.0' },
    }
    // Load the CommonJS entry point without Electron, timers or a network connection.
    const mod = { exports: {} as { checkForUpdates: () => Promise<{ updateInfo: unknown }> } }
    runInNewContext(readFileSync(join(process.cwd(), 'electron/updater.cjs'), 'utf8'), {
      module: mod, process: { platform: process.platform }, require: (id: keyof typeof modules) => modules[id],
    })
    const result = await mod.exports.checkForUpdates()
    expect(result.updateInfo).toEqual(isUpdateAvailable ? updateInfo : null)
  })
})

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
    const top = text((h.tray.menu as any[])[1])
    expect(top).toContain('12,345 sats')
    expect(top).toContain('≈ $1.23 · Savings')
    expect(labels()).toContain('Payment requests (2)')
    expect(labels()).toContain('Waiting for your approval (1)')
    expect(String(h.tray.image.path)).toMatch(/[Bb]adge/)
    expect(h.tray.tip).toBe('BSV Browser · 12,345 sats · 3 waiting')
    if (process.platform === 'darwin') expect(h.tray.title).toBe(' 3')
    // Paying a person opens Pay with them filled in.
    expect(item('Pay…').accelerator).toBe('CmdOrCtrl+N')
    expect(item('Pay…').registerAccelerator).toBe(false)
    const again = item('Pay again')
    expect(again.submenu.map((entry: any) => entry.label)).toEqual(['Alice'])
    again.submenu[0].click()
    expect(webContents.send).toHaveBeenCalledWith('tray:navigate', `/dashboard/payments?tab=send&to=${KEY}`)
    item('Copy identifier').click()
    expect(h.clipboard).toContain(KEY)
  })

  it('keeps the balance out of the menu and tooltip while it is hidden, and names a test network', async () => {
    const { update } = await setup()
    await update({ unlocked: true, walletName: 'Main', network: 'test', balance: '500 sats', hidden: true })
    const top = text((h.tray.menu as any[])[1])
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
    expect(labels()).not.toContain('Copy identifier')
  })

  it('turns the icon only for work that takes a while, then shows the check briefly', async () => {
    const { webContents, update } = await setup()
    await update({ unlocked: true, network: 'main', balance: '1 sat' })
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

  // ── Best-in-class additions ────────────────────────────────────────────────

  const TXID = 'ab'.repeat(32)
  const NOW = new Date('2026-12-07T12:00:00Z').getTime()
  const full = (extra: Record<string, unknown> = {}) => ({
    unlocked: true, walletName: 'Savings', network: 'main', balance: '12,400 sats', identityKey: KEY, online: true,
    checkedAt: NOW - 2 * 60_000, requests: 1, approvals: 1,
    waiting: [{ kind: 'spend', who: 'peck.shop', amount: '500 sats' }, { kind: 'request', who: 'Alice', amount: '2,000 sats' }],
    recent: [{ txid: TXID, amount: '+1,200 sats', who: 'Alice', at: NOW - 2 * 3_600_000 }, { txid: 'cd'.repeat(32), amount: '−50 sats', who: 'peck.shop', pending: true }],
    paymentLink: `peerpay:${KEY}?url=https%3A%2F%2Fmessagebox.babbage.systems`,
    profiles: [{ id: '0', name: 'Default', active: true }, { id: '1', name: 'Work', active: false }],
    apps: [{ name: 'Peck', url: 'https://peck.shop/' }, { name: 'Evil', url: 'javascript:alert(1)' }, { name: 'File', url: 'file:///etc/passwd' }],
    autoLockAt: NOW + 12 * 60_000,
    ...extra,
  })

  it('lays out the unlocked menu: status, balance, actions, waiting by name, submenus, switches', async () => {
    vi.setSystemTime(NOW)
    await setup()
    const { update } = await setup()
    await update(full())
    const all = labels()
    expect(all[0]).toBe('Mainnet · Up to date · checked 2 min ago')
    expect((h.tray.menu as any[])[0].enabled).toBe(false)
    expect(all).toEqual(expect.arrayContaining(['Pay…', 'Get paid…', 'Copy payment link', 'peck.shop wants to spend 500 sats', 'Alice asks for 2,000 sats',
      'Activity', 'Open an app', 'Switch profile', 'Lock wallet', 'Locks in 12 min', 'Hide balance', 'Mute notifications', 'Apps can reach your wallet']))
    // The lock timer sits right under Lock.
    expect(all[all.indexOf('Lock wallet') + 1]).toBe('Locks in 12 min')
    const activity = item('Activity').submenu.map((entry: any) => entry.label).filter(Boolean)
    expect(activity).toEqual(['+1,200 sats · Alice · 2 h', '−50 sats · peck.shop (pending)', 'Show all activity'])
    // Only http(s) apps make it into the menu.
    expect(item('Open an app').submenu.map((entry: any) => entry.label)).toEqual(['Peck'])
    const profiles = item('Switch profile').submenu
    expect(profiles.map((entry: any) => [entry.label, entry.type, entry.checked])).toEqual([['Default', 'radio', true], ['Work', 'radio', false]])
    expect(item('Apps can reach your wallet').checked).toBe(true)
  })

  it('opens what was clicked: activity details, requests, apps in the browser, the payment link', async () => {
    vi.setSystemTime(NOW)
    const { update, webContents, win } = await setup()
    await update(full())
    item('Activity').submenu[0].click()
    expect(webContents.send).toHaveBeenCalledWith('tray:navigate', `/dashboard/activity?txid=${TXID}`)
    item('Alice asks for 2,000 sats').click()
    expect(webContents.send).toHaveBeenCalledWith('tray:navigate', '/dashboard/payments?tab=receive')
    item('peck.shop wants to spend 500 sats').click()
    expect(win.focus).toHaveBeenCalled()
    item('Open an app').submenu[0].click()
    expect(h.opened).toEqual(['https://peck.shop/'])
    item('Copy payment link').click()
    expect(h.clipboard.at(-1)).toBe(`peerpay:${KEY}?url=https%3A%2F%2Fmessagebox.babbage.systems`)
  })

  it('says "+N more" past five waiting items, and keeps amounts out while hidden', async () => {
    const { update } = await setup()
    const five = Array.from({ length: 5 }, (_, i) => ({ kind: 'access', who: `app${i}.com` }))
    await update(full({ waiting: five, approvals: 8, requests: 0, hidden: true }))
    expect(labels()).toContain('app0.com asks for permission')
    expect(labels()).toContain('+3 more')
    await update(full({ hidden: true, waiting: [{ kind: 'spend', who: 'peck.shop' }, { kind: 'request', who: '' }] }))
    expect(labels()).toContain('peck.shop wants to make a payment')
    expect(labels()).toContain('Someone asks to be paid')
    expect(h.tray.tip).toBe('BSV Browser · 2 waiting')
    expect(item('Hide balance').checked).toBe(true)
  })

  it('sends only whitelisted actions to the page', async () => {
    const { update, webContents, tray } = await setup()
    await update(full())
    item('Hide balance').click({ checked: true })
    expect(webContents.send).toHaveBeenCalledWith('tray:action', { action: 'hide-balance', value: true })
    item('Switch profile').submenu[1].click()
    expect(webContents.send).toHaveBeenCalledWith('tray:action', { action: 'switch-profile', value: '1' })
    item('Mute notifications').submenu.find((entry: any) => entry.label === 'For 1 hour').click()
    expect(webContents.send).toHaveBeenCalledWith('tray:action', { action: 'mute', value: '1h' })
    expect(tray.sendTrayAction('lock-everything', true)).toBe(false)
    expect(tray.sendTrayAction('mute', 'forever')).toBe(false)
    expect(tray.sendTrayAction('switch-profile', '../etc')).toBe(false)
    expect(tray.sendTrayAction('hide-balance', 'yes')).toBe(false)
    // Clicking the open profile does nothing.
    webContents.send.mockClear()
    item('Switch profile').submenu[0].click()
    expect(webContents.send).not.toHaveBeenCalled()
  })

  it('shows the mute and which choice is on', async () => {
    vi.setSystemTime(NOW)
    const { update } = await setup()
    await update(full({ mutedUntil: NOW + 45 * 60_000 }))
    const mute = item('Mute notifications').submenu
    expect(mute[0].label).toMatch(/^Muted until /)
    expect(mute[0].enabled).toBe(false)
    expect(mute.find((entry: any) => entry.label === 'For 1 hour').checked).toBe(true)
    await update(full())
    expect(item('Mute notifications').submenu.find((entry: any) => entry.label === 'Off').checked).toBe(true)
  })

  it('validates what the page sends: links, profiles, recent txids, apps', async () => {
    const { tray } = await setup()
    const clean = tray.sanitizeState(full({
      paymentLink: 'javascript:alert(1)',
      profiles: [{ id: 'x', name: 'Bad' }, { id: '0,1', name: 'Good', active: true }],
      recent: [{ txid: 'nope' }, { txid: TXID.toUpperCase() }],
      waiting: [{ kind: 'steal', who: 'x' }, { kind: 'access', who: 'ok.app' }],
    }))
    expect(clean.paymentLink).toBeUndefined()
    expect(clean.profiles).toEqual([{ id: '0,1', name: 'Good', active: true }])
    expect(clean.recent!.map(entry => entry.txid)).toEqual([TXID])
    expect(clean.waiting).toEqual([{ kind: 'access', who: 'ok.app', amount: undefined }])
    expect(clean.apps!.map(entry => entry.url)).toEqual(['https://peck.shop/'])
    expect(tray.safeHttpUrl('http://example.com/x')).toBe('http://example.com/x')
    expect(tray.safeHttpUrl('https://user:pw@example.com')).toBeUndefined()
    expect(tray.safeHttpUrl('file:///etc/passwd')).toBeUndefined()
    expect(tray.safeHttpUrl('peerpay:abc')).toBeUndefined()
  })

  it('says when it is offline or can’t reach the network, and dims the icon', async () => {
    const { update } = await setup()
    await update(full({ online: false, requests: 0, approvals: 0, waiting: [] }))
    expect(labels()[0]).toBe('Offline')
    expect(String(h.tray.image.path)).toMatch(/[Dd]immed/)
    expect(h.tray.tip).toContain('Offline')
    await update(full({ errorKind: 'unreachable' }))
    expect(labels()[0]).toBe('Can’t reach the network')
    await update(full({ checkedAt: undefined, network: 'test' }))
    expect(labels()[0]).toBe('Testnet · Checking…')
  })

  it('picks the icon by precedence: locked > dimmed > badge > test > plain', async () => {
    const { tray } = await setup()
    const v = (state: any, paused = false) => tray.idleVariant(state, paused)
    expect(v({ unlocked: false, online: false, requests: 3, network: 'test' })).toBe('locked')
    expect(v({ unlocked: true, online: false, requests: 3, network: 'test' })).toBe('dimmed')
    expect(v({ unlocked: true, requests: 3, network: 'test' }, true)).toBe('dimmed')
    expect(v({ unlocked: true, approvals: 1, network: 'test' })).toBe('badge')
    expect(v({ unlocked: true, network: 'test' })).toBe('test')
    expect(v({ unlocked: true, network: 'main' })).toBe('plain')
    // Locked at start: the padlock icon and the tooltip say so.
    expect(String(h.tray.image.path)).toMatch(/[Ll]ocked/)
    expect(h.tray.tip).toBe('BSV Browser · Locked')
  })

  it('pauses apps from the checkbox and follows the bridge', async () => {
    const { update } = await setup()
    await update(full({ requests: 0, approvals: 0, waiting: [] }))
    item('Apps can reach your wallet').click({ checked: false })
    expect(h.paused).toBe(true)
    await vi.advanceTimersByTimeAsync(100)
    expect(item('Apps can reach your wallet').checked).toBe(false)
    expect(String(h.tray.image.path)).toMatch(/[Dd]immed/)
    expect(h.tray.tip).toContain('Apps paused')
    // Paused elsewhere (the other way round): the menu follows.
    h.pausedListeners.forEach(fn => { h.paused = false; fn(false) })
    await vi.advanceTimersByTimeAsync(100)
    expect(item('Apps can reach your wallet').checked).toBe(true)
  })

  it('offers Touch ID while locked when it can, and shows the window if it fails', async () => {
    h.canUnlock = true
    const { tray, win } = await setup()
    h.canUnlock = true
    tray.resetTrayState()
    await vi.advanceTimersByTimeAsync(200)
    const touch = (h.tray.menu as any[]).find(entry => /Touch ID|Windows Hello/.test(entry.label || ''))
    expect(touch).toBeTruthy()
    expect(labels()).toContain('Apps can reach your wallet')
    expect(labels().some(label => label.startsWith('Pay'))).toBe(false)
    touch.click()
    await vi.advanceTimersByTimeAsync(10)
    expect(h.unlockCalls).toBe(1)
    expect(win.focus).toHaveBeenCalled()
  })

  it('offers "Restart to update" once an update has downloaded, and installs it as a real quit', async () => {
    const installUpdate = vi.fn()
    const { tray, win } = await setup({ getUpdateState: () => ({ ready: true, updateInfo: { version: '2.1.0' } }), installUpdate, checkForUpdates: async () => undefined })
    expect(labels()[0]).toBe('Restart to update to 2.1.0')
    expect(labels()).not.toContain('Check for updates…')
    item('Restart to update to 2.1.0').click()
    expect(installUpdate).toHaveBeenCalled()
    // The quit is real: closing no longer hides to the tray.
    const listeners: Record<string, (event: any) => void> = {}
    tray.keepRunningOnClose({ ...win, on: (name: string, fn: any) => { listeners[name] = fn } } as any)
    const event = { preventDefault: vi.fn() }
    listeners.close(event)
    expect(event.preventDefault).not.toHaveBeenCalled()
  })

  it('handles taskbar-task launches only for whitelisted actions', async () => {
    const { tray, update, webContents } = await setup()
    await update(full())
    expect(tray.trayLaunchAction(['exe', '--tray-action=pay'])).toBe('pay')
    expect(tray.trayLaunchAction(['exe', '--tray-action=rm -rf'])).toBeNull()
    expect(tray.trayLaunchAction(['exe', '--hidden'])).toBeNull()
    expect(tray.handleLaunchArgs(['exe', '--tray-action=get-paid'])).toBe(true)
    expect(webContents.send).toHaveBeenCalledWith('tray:navigate', '/dashboard/payments?tab=receive')
    expect(tray.handleLaunchArgs(['exe', '--tray-action=lock'])).toBe(true)
    // From outside the window: it locks even over an open sheet (fromTray).
    expect(webContents.send).toHaveBeenCalledWith('app-command', { command: 'lock', fromTray: true })
    expect(tray.handleLaunchArgs(['exe'])).toBe(false)
  })

  it('opens Pay… asked for while locked once the wallet is unlocked (a first launch from the task)', async () => {
    const { tray, update, webContents, win } = await setup()
    expect(tray.handleLaunchArgs(['exe', '--tray-action=pay'])).toBe(true)
    expect(win.focus).toHaveBeenCalled()
    expect(webContents.send).not.toHaveBeenCalledWith('tray:navigate', expect.anything())
    await update(full())
    expect(webContents.send).toHaveBeenCalledWith('tray:navigate', '/dashboard/payments?tab=send')
    // Only once.
    webContents.send.mockClear()
    await update({ unlocked: false })
    await update(full())
    expect(webContents.send).not.toHaveBeenCalledWith('tray:navigate', expect.anything())
  })

  it('a Lock task while locked drops a waiting Pay…', async () => {
    const { tray, update, webContents } = await setup()
    tray.handleLaunchArgs(['exe', '--tray-action=pay'])
    tray.handleLaunchArgs(['exe', '--tray-action=lock'])
    await update(full())
    expect(webContents.send).not.toHaveBeenCalledWith('tray:navigate', expect.anything())
  })

  it('answers tray settings only to the main window', async () => {
    const { webContents } = await setup()
    // ipcMain.handle turns the throw into a rejected invoke for the caller.
    expect(() => h.handle.get('tray:get-settings')!({ sender: {}, senderFrame: {} })).toThrow('Untrusted')
    expect(() => h.handle.get('tray:set-settings')!({ sender: webContents, senderFrame: {} }, { keepInDock: true })).toThrow('Untrusted')
    expect(h.handle.get('tray:get-settings')!({ sender: webContents, senderFrame: webContents.mainFrame })).toMatchObject({ keepInDock: false })
  })

  it('builds the Dock menu (macOS) and taskbar tasks (Windows)', async () => {
    const { update } = await setup()
    await update(full({ people: [{ name: 'Alice', recipient: KEY }] }))
    if (process.platform === 'darwin') {
      const dock = (h.dockMenu as any[]).map(entry => entry.label).filter(Boolean)
      expect(dock).toEqual(['Pay…', 'Get paid…', 'Copy payment link', 'Lock wallet', 'Pay again', 'Alice'])
    }
    if (process.platform === 'win32') expect(h.userTasks.map((task: any) => task.arguments)).toEqual(['--tray-action=pay', '--tray-action=get-paid', '--tray-action=lock'])
  })

  it('pops up the menu for the global shortcut where it can, else shows the window', async () => {
    const { tray, win } = await setup()
    tray.popUpTrayMenu()
    if (process.platform === 'darwin' || process.platform === 'win32') expect(h.popups).toBe(1)
    else expect(win.focus).toHaveBeenCalled()
  })

  it('keeps keys it does not own in tray-settings.json (the global hotkey)', async () => {
    const { readFileSync, writeFileSync } = await import('fs')
    const { webContents } = await setup()
    const file = join(h.userData, 'tray-settings.json')
    writeFileSync(file, JSON.stringify({ globalHotkey: 'CmdOrCtrl+Shift+B' }))
    await h.handle.get('tray:set-settings')!({ sender: webContents, senderFrame: webContents.mainFrame }, { keepInDock: true })
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ globalHotkey: 'CmdOrCtrl+Shift+B', keepInDock: true })
  })

  it('uses the page’s words for new items, filling in names and amounts', async () => {
    const { update, webContents } = await setup()
    h.on.get('tray:labels')!({ sender: webContents }, { tray_wait_request: '{{who}} vraagt {{amount}}', tray_tip_waiting: '{{count}} wachtend' })
    await update(full())
    expect(labels()).toContain('Alice vraagt 2,000 sats')
    expect(h.tray.tip).toContain('2 wachtend')
  })
})
