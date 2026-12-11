/**
 * The approval popup by the tray icon (electron/approvalPanel.ts, approvalPanelPosition.ts,
 * approvalRoute.ts): where it goes on each platform, when a request uses it instead of the
 * window's bottom sheet, that only the main window's page can drive it, and how a request waits
 * while the wallet is locked.
 */
import fs from 'fs'
import path from 'path'
import { describe, expect, test, vi } from 'vitest'
import { MENU_BAR_GAP, PANEL_MARGIN, panelBounds, reservedEdge, usableTrayBounds, type Rect } from '../electron/approvalPanelPosition'
import { isWaylandSession, routeApproval, type ApprovalRouteInput } from '../electron/approvalRoute'
import { CHANNELS, createApprovalPanel, LOCKED_HOLD_MS, NEVER_CLICKED_HIDE_MS, PANEL_FRAME_NAME, PANEL_WIDTH, panelWindowOptions, type ApprovalPanelDeps } from '../electron/approvalPanel'

const ROOT = path.resolve(__dirname, '..')
const flush = async () => { for (let i = 0; i < 4; i++) await Promise.resolve() }
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8')
const size = { width: 380, height: 300 }

// A 1440×900 Mac with a 25pt menu bar.
const macDisplay = { bounds: { x: 0, y: 0, width: 1440, height: 900 }, workArea: { x: 0, y: 25, width: 1440, height: 875 } }
// A 1920×1080 Windows screen with a 40px taskbar at the bottom.
const winBottom = { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } }

describe('panelBounds', () => {
  test('macOS: centred under the menu bar icon, just below the bar', () => {
    const tray: Rect = { x: 1200, y: 0, width: 24, height: 25 }
    const b = panelBounds({ platform: 'darwin', size, tray, display: macDisplay })
    expect(b.x).toBe(Math.round(1212 - 190))
    expect(b.y).toBe(25 + MENU_BAR_GAP)
    expect(b).toMatchObject({ width: 380, height: 300 })
  })

  test('macOS: an icon near the right edge keeps the popup on screen', () => {
    const tray: Rect = { x: 1420, y: 0, width: 20, height: 25 }
    const b = panelBounds({ platform: 'darwin', size, tray, display: macDisplay })
    expect(b.x + b.width).toBe(1440 - PANEL_MARGIN)
  })

  test('macOS: an icon hidden behind the notch (zero or off-screen bounds) falls back to the top right', () => {
    for (const tray of [{ x: 0, y: 0, width: 0, height: 0 }, { x: -3000, y: 0, width: 24, height: 25 }, null]) {
      const b = panelBounds({ platform: 'darwin', size, tray, display: macDisplay })
      expect(b).toEqual({ x: 1440 - 380 - PANEL_MARGIN, y: 25 + PANEL_MARGIN, width: 380, height: 300 })
    }
  })

  test('Windows, taskbar at the bottom: above the icon', () => {
    const tray: Rect = { x: 1700, y: 1044, width: 32, height: 32 }
    const b = panelBounds({ platform: 'win32', size, tray, display: winBottom })
    expect(b.y + b.height).toBe(1040 - PANEL_MARGIN)
    expect(b.x).toBe(Math.round(1716 - 190))
  })

  test('Windows, taskbar on the left or right: beside it, level with the icon', () => {
    const left = { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 60, y: 0, width: 1860, height: 1080 } }
    const tl: Rect = { x: 14, y: 900, width: 32, height: 32 }
    const bl = panelBounds({ platform: 'win32', size, tray: tl, display: left })
    expect(bl.x).toBe(60 + PANEL_MARGIN)
    expect(bl.y + bl.height).toBeLessThanOrEqual(1080 - PANEL_MARGIN)
    const right = { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1860, height: 1080 } }
    const br = panelBounds({ platform: 'win32', size, tray: { x: 1874, y: 500, width: 32, height: 32 }, display: right })
    expect(br.x + br.width).toBe(1860 - PANEL_MARGIN)
    expect(br.y).toBe(Math.round(516 - 150))
  })

  test('Windows, taskbar at the top', () => {
    const top = { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 40, width: 1920, height: 1040 } }
    const b = panelBounds({ platform: 'win32', size, tray: { x: 1700, y: 4, width: 32, height: 32 }, display: top })
    expect(b.y).toBe(40 + PANEL_MARGIN)
  })

  test('Windows, auto-hiding taskbar: by which half the icon is in', () => {
    const full = { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1080 } }
    const b = panelBounds({ platform: 'win32', size, tray: { x: 1700, y: 1044, width: 32, height: 32 }, display: full })
    expect(b.y + b.height).toBe(1080 - PANEL_MARGIN)
  })

  test('Windows without a usable icon (overflow): bottom right', () => {
    const b = panelBounds({ platform: 'win32', size, tray: { x: 0, y: 0, width: 0, height: 0 }, display: winBottom })
    expect(b).toEqual({ x: 1920 - 380 - PANEL_MARGIN, y: 1040 - 300 - PANEL_MARGIN, width: 380, height: 300 })
  })

  test('Linux without an icon position: top right', () => {
    const b = panelBounds({ platform: 'linux', size, tray: null, display: winBottom })
    expect(b).toEqual({ x: 1920 - 380 - PANEL_MARGIN, y: PANEL_MARGIN, width: 380, height: 300 })
  })

  test('a second display: stays inside that display', () => {
    const second = { bounds: { x: 1440, y: -200, width: 2560, height: 1440 }, workArea: { x: 1440, y: -175, width: 2560, height: 1415 } }
    const b = panelBounds({ platform: 'darwin', size, tray: { x: 3900, y: -200, width: 24, height: 25 }, display: second })
    expect(b.x).toBeGreaterThanOrEqual(1440)
    expect(b.x + b.width).toBeLessThanOrEqual(1440 + 2560 - PANEL_MARGIN)
    expect(b.y).toBe(-175 + MENU_BAR_GAP)
  })

  test('taller than the screen: limited to the work area (the content scrolls)', () => {
    const b = panelBounds({ platform: 'darwin', size: { width: 380, height: 5000 }, tray: { x: 1200, y: 0, width: 24, height: 25 }, display: macDisplay })
    expect(b.height).toBe(875 - PANEL_MARGIN * 2)
    expect(b.y + b.height).toBeLessThanOrEqual(900)
  })

  test('usableTrayBounds and reservedEdge', () => {
    expect(usableTrayBounds({ x: 10, y: 10, width: 0, height: 20 }, macDisplay)).toBe(false)
    expect(usableTrayBounds({ x: 10, y: 0, width: 20, height: 20 }, macDisplay)).toBe(true)
    expect(reservedEdge(macDisplay)).toBe('top')
    expect(reservedEdge(winBottom)).toBe('bottom')
    expect(reservedEdge({ bounds: winBottom.bounds, workArea: winBottom.bounds })).toBe(null)
  })
})

describe('routeApproval', () => {
  const base: ApprovalRouteInput = { enabled: true, wayland: false, kind: 'permission', window: { exists: true, visible: false, focused: false, minimized: false } }
  const cases: [string, Partial<ApprovalRouteInput>, 'sheet' | 'panel'][] = [
    ['hidden in the tray', {}, 'panel'],
    ['visible behind another app', { window: { exists: true, visible: true, focused: false, minimized: false } }, 'panel'],
    ['minimised', { window: { exists: true, visible: true, focused: true, minimized: true } }, 'panel'],
    ['in front', { window: { exists: true, visible: true, focused: true, minimized: false } }, 'sheet'],
    ['setting off', { enabled: false }, 'sheet'],
    ['Wayland', { wayland: true }, 'sheet'],
    ['needs typing', { kind: 'typing' }, 'sheet'],
    ['no window', { window: { exists: false, visible: false, focused: false, minimized: false } }, 'sheet'],
  ]
  test.each(cases)('%s', (_name, over, expected) => {
    expect(routeApproval({ ...base, ...over })).toBe(expected)
  })

  test('isWaylandSession', () => {
    expect(isWaylandSession('linux', { XDG_SESSION_TYPE: 'wayland' })).toBe(true)
    expect(isWaylandSession('linux', { WAYLAND_DISPLAY: 'wayland-0' })).toBe(true)
    expect(isWaylandSession('linux', { XDG_SESSION_TYPE: 'x11' })).toBe(false)
    expect(isWaylandSession('darwin', { WAYLAND_DISPLAY: 'x' })).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// The controller
// ---------------------------------------------------------------------------

function fakeWindow () {
  const handlers: Record<string, (() => void)[]> = {}
  const win = {
    visible: false,
    destroyed: false,
    bounds: null as Rect | null,
    isDestroyed: () => win.destroyed,
    isVisible: () => win.visible,
    showInactive: vi.fn(() => { win.visible = true }),
    hide: vi.fn(() => { win.visible = false }),
    setBounds: vi.fn((b: Rect) => { win.bounds = b }),
    setBackgroundColor: vi.fn(),
    setAlwaysOnTop: vi.fn(),
    setVisibleOnAllWorkspaces: vi.fn(),
    on: (event: string, fn: () => void) => { (handlers[event] ||= []).push(fn); return win },
    emit: (event: string) => (handlers[event] || []).forEach(fn => fn()),
    webContents: { on: vi.fn(), setWindowOpenHandler: vi.fn() },
  }
  return win
}

function setup (over: Partial<ApprovalPanelDeps> = {}) {
  let clock = 0
  const timers: { at: number; fn: () => void }[] = []
  const mainContents = { isDestroyed: () => false, send: vi.fn(), setBackgroundThrottling: vi.fn() }
  const main = { isDestroyed: () => false, isVisible: () => false, isFocused: () => false, isMinimized: () => false, webContents: mainContents }
  const deps: ApprovalPanelDeps = {
    platform: 'darwin',
    env: {},
    getMainWindow: () => main as any,
    getTrayBounds: () => ({ x: 1200, y: 0, width: 24, height: 25 }),
    displayNearest: () => macDisplay,
    cursor: () => ({ x: 0, y: 0 }),
    isEnabled: () => true,
    showMainWindow: vi.fn(),
    onVisibilityChange: vi.fn(),
    vault: { isLocked: () => false, canUnlockWithBiometrics: async () => true, unlockInBackground: vi.fn(async () => true) },
    now: () => clock,
    setTimer: (fn, ms) => { const t = { at: clock + ms, fn }; timers.push(t); return t },
    clearTimer: timer => { const i = timers.indexOf(timer as any); if (i >= 0) timers.splice(i, 1) },
    ...over,
  }
  const panel = createApprovalPanel(deps)
  const advance = async (ms: number) => {
    const end = clock + ms
    for (;;) {
      timers.sort((a, b) => a.at - b.at)
      const next = timers[0]
      if (!next || next.at > end) break
      timers.shift()
      clock = next.at
      next.fn()
      await Promise.resolve(); await Promise.resolve()
    }
    clock = end
  }
  return { panel, deps, main, mainContents, advance }
}

describe('createApprovalPanel', () => {
  test('only our blank popup may open, once', () => {
    const { panel } = setup()
    expect(panel.windowOpenOverride({ url: 'https://evil.example', frameName: PANEL_FRAME_NAME })).toBe(null)
    expect(panel.windowOpenOverride({ url: 'about:blank', frameName: 'other' })).toBe(null)
    const options = panel.windowOpenOverride({ url: 'about:blank', frameName: PANEL_FRAME_NAME })
    expect(options).toMatchObject({ show: false, frame: false, skipTaskbar: true, type: 'panel', width: PANEL_WIDTH })
    panel.attach(fakeWindow() as any)
    expect(panel.windowOpenOverride({ url: 'about:blank', frameName: PANEL_FRAME_NAME })).toBe(null)
  })

  test('window options per platform', () => {
    expect(panelWindowOptions('darwin', '#000000').type).toBe('panel')
    expect(panelWindowOptions('linux', '#000000').type).toBe('utility')
    expect(panelWindowOptions('win32', '#000000').type).toBeUndefined()
  })

  test('IPC from anything but the main window is ignored', async () => {
    const { panel, deps } = setup()
    panel.attach(fakeWindow() as any)
    const stranger = { isDestroyed: () => false } as any
    expect(panel.onSize(stranger, { height: 300 })).toBe(false)
    expect(panel.onHide(stranger)).toBe(false)
    expect(panel.onOpenApp(stranger)).toBe(false)
    expect(panel.onBridgeReady(stranger)).toBe(false)
    expect(await panel.onUnlock(stranger)).toBe(false)
    expect(deps.showMainWindow).not.toHaveBeenCalled()
    expect(deps.vault.unlockInBackground).not.toHaveBeenCalled()
  })

  test('the first size shows it without focus, placed by the tray icon; later sizes re-place it', () => {
    const { panel, mainContents } = setup()
    const win = fakeWindow()
    panel.attach(win as any)
    expect(mainContents.setBackgroundThrottling).toHaveBeenCalledWith(false)
    expect(panel.onSize(mainContents as any, { height: 300, background: '#121212' })).toBe(true)
    expect(win.showInactive).toHaveBeenCalledTimes(1)
    expect(win.bounds).toMatchObject({ y: 25 + MENU_BAR_GAP, height: 300 })
    expect(win.setBackgroundColor).toHaveBeenCalledWith('#121212')
    panel.onSize(mainContents as any, { height: 420, background: 'red; x' })
    expect(win.showInactive).toHaveBeenCalledTimes(1)
    expect(win.bounds?.height).toBe(420)
    expect(win.setBackgroundColor).toHaveBeenCalledTimes(1)
  })

  test('a click elsewhere after using it hides it; the request stays; "Review request" shows it again', async () => {
    const { panel, mainContents } = setup()
    const win = fakeWindow()
    panel.attach(win as any)
    panel.onSize(mainContents as any, { height: 300 })
    win.emit('blur') // never focused: stays
    expect(win.visible).toBe(true)
    win.emit('focus')
    win.emit('blur')
    await flush()
    expect(win.visible).toBe(false)
    // A new size while hidden by the user doesn't bring it back by itself.
    panel.onSize(mainContents as any, { height: 310 })
    expect(win.visible).toBe(false)
    expect(panel.canReopen()).toBe(true)
    expect(panel.reopen()).toBe(true)
    expect(win.visible).toBe(true)
  })

  test('never clicked: hides after the timeout', async () => {
    const { panel, mainContents, advance } = setup()
    const win = fakeWindow()
    panel.attach(win as any)
    panel.onSize(mainContents as any, { height: 300 })
    await advance(NEVER_CLICKED_HIDE_MS - 1)
    expect(win.visible).toBe(true)
    await advance(1)
    expect(win.visible).toBe(false)
  })

  test('opening the tray menu puts it away; the window coming forward moves the request to its sheet', async () => {
    const { panel, mainContents } = setup()
    const win = fakeWindow()
    panel.attach(win as any)
    panel.onSize(mainContents as any, { height: 300 })
    panel.onTrayMenuOpen()
    await flush()
    expect(win.visible).toBe(false)
    panel.reopen()
    panel.onMainWindowFocus()
    await flush()
    expect(win.visible).toBe(false)
    expect(mainContents.send).toHaveBeenCalledWith(CHANNELS.useSheet, undefined)
  })

  test('fades in when shown, fades out before hiding or closing', async () => {
    const fades: number[] = []
    const s = setup({ fadeWindow: async (_win, to) => { fades.push(to) } })
    const win = Object.assign(fakeWindow(), { setOpacity: vi.fn(), destroy: vi.fn() })
    s.panel.attach(win as any)
    s.panel.onSize(s.mainContents as any, { height: 300 })
    expect(win.setOpacity).toHaveBeenCalledWith(0)
    expect(fades).toEqual([1])
    s.panel.onTrayMenuOpen()
    await Promise.resolve(); await Promise.resolve()
    expect(fades).toEqual([1, 0])
    expect(win.visible).toBe(false)
    s.panel.reopen()
    expect(s.panel.onClose({} as any)).toBe(false)
    s.panel.onClose(s.mainContents as any)
    await Promise.resolve(); await Promise.resolve()
    expect(fades).toEqual([1, 0, 1, 0])
    expect(win.destroy).toHaveBeenCalled()
  })

  test('the main page reloading or crashing closes the popup it drew', () => {
    const { panel } = setup()
    const win = Object.assign(fakeWindow(), { destroy: vi.fn() })
    panel.attach(win as any)
    panel.onMainPageGone()
    expect(win.destroy).toHaveBeenCalled()
    expect(read('electron/main.ts')).toMatch(/did-start-loading', \(\) => approvalPanel\(\)\?\.onMainPageGone\(\)/)
  })

  test('closed: throttling comes back and nothing is left to reopen', () => {
    const { panel, mainContents } = setup()
    const win = fakeWindow()
    panel.attach(win as any)
    win.destroyed = true
    win.emit('closed')
    expect(mainContents.setBackgroundThrottling).toHaveBeenLastCalledWith(true)
    expect(panel.canReopen()).toBe(false)
    expect(panel.reopen()).toBe(false)
  })

  test('route uses the main window and the setting', () => {
    const focused = setup({ getMainWindow: () => ({ isDestroyed: () => false, isVisible: () => true, isFocused: () => true, isMinimized: () => false, webContents: {} }) as any })
    expect(focused.panel.route('permission')).toBe('sheet')
    expect(setup().panel.route('permission')).toBe('panel')
    expect(setup({ isEnabled: () => false }).panel.route('permission')).toBe('sheet')
    expect(setup({ platform: 'linux', env: { XDG_SESSION_TYPE: 'wayland' } }).panel.route('permission')).toBe('sheet')
  })

  test('unlock: Touch ID in the background; without it, the lock screen', async () => {
    const ok = setup()
    expect(await ok.panel.onUnlock(ok.mainContents as any)).toBe(true)
    expect(ok.deps.vault.unlockInBackground).toHaveBeenCalled()
    expect(ok.deps.showMainWindow).not.toHaveBeenCalled()
    const none = setup({ vault: { isLocked: () => true, canUnlockWithBiometrics: async () => false, unlockInBackground: vi.fn(async () => true) } })
    expect(await none.panel.onUnlock(none.mainContents as any)).toBe(false)
    expect(none.deps.vault.unlockInBackground).not.toHaveBeenCalled()
    expect(none.deps.showMainWindow).toHaveBeenCalled()
  })

  test('locked: the request waits until the wallet is open and listening, then goes through', async () => {
    let locked = true
    const s = setup({ vault: { isLocked: () => locked, canUnlockWithBiometrics: async () => true, unlockInBackground: vi.fn(async () => true) } })
    const held = s.panel.holdLockedRequest('example.com')
    await s.advance(0)
    expect(s.mainContents.send).toHaveBeenCalledWith(CHANNELS.locked, { site: 'example.com' })
    await s.advance(1000)
    locked = false
    await s.advance(1000)
    // Unlocked, but the wallet isn't listening yet: still waiting.
    s.panel.onBridgeReady(s.mainContents as any)
    await s.advance(500)
    expect(await held).toBe(true)
    expect(s.mainContents.send).toHaveBeenLastCalledWith(CHANNELS.locked, null)
  })

  test('locked and never unlocked: refused after the wait', async () => {
    const s = setup({ vault: { isLocked: () => true, canUnlockWithBiometrics: async () => true, unlockInBackground: vi.fn(async () => true) } })
    const held = s.panel.holdLockedRequest('example.com')
    await s.advance(LOCKED_HOLD_MS + 500)
    expect(await held).toBe(false)
  })

  test('locked without Touch ID: the lock screen opens and the request still waits', async () => {
    const s = setup({ vault: { isLocked: () => true, canUnlockWithBiometrics: async () => false, unlockInBackground: vi.fn(async () => true) } })
    void s.panel.holdLockedRequest('example.com')
    await s.advance(0)
    expect(s.deps.showMainWindow).toHaveBeenCalled()
    expect(s.mainContents.send).not.toHaveBeenCalledWith(CHANNELS.locked, expect.anything())
  })

  test('locked with the setting off, or not locked: not held (refused as before)', async () => {
    const off = setup({ isEnabled: () => false, vault: { isLocked: () => true, canUnlockWithBiometrics: async () => true, unlockInBackground: vi.fn(async () => true) } })
    expect(await off.panel.holdLockedRequest('example.com')).toBe(false)
    const open = setup()
    expect(await open.panel.holdLockedRequest('example.com')).toBe(false)
  })

  test('locked with the window in front: waits for its lock screen, no popup', async () => {
    let locked = true
    const front = { isDestroyed: () => false, isVisible: () => true, isFocused: () => true, isMinimized: () => false, webContents: { isDestroyed: () => false, send: vi.fn(), setBackgroundThrottling: vi.fn() } }
    const s = setup({ getMainWindow: () => front as any, vault: { isLocked: () => locked, canUnlockWithBiometrics: async () => true, unlockInBackground: vi.fn(async () => true) } })
    const held = s.panel.holdLockedRequest('example.com')
    await s.advance(0)
    expect(front.webContents.send).not.toHaveBeenCalledWith(CHANNELS.locked, expect.anything())
    expect(s.deps.showMainWindow).not.toHaveBeenCalled()
    await s.advance(1000)
    locked = false
    s.panel.onBridgeReady(front.webContents as any)
    await s.advance(500)
    expect(await held).toBe(true)
  })
})

describe('wiring', () => {
  test('main lets only the popup open, and attaches it', () => {
    const main = read('electron/main.ts')
    expect(main).toMatch(/windowOpenOverride\(\{ url, frameName \}\)/)
    expect(main).toMatch(/did-create-window[\s\S]{0,200}PANEL_FRAME_NAME[\s\S]{0,120}attach\(child\)[\s\S]{0,40}child\.destroy\(\)/)
    expect(main).toMatch(/on\('focus', \(\) => approvalPanel\(\)\?\.onMainWindowFocus\(\)\)/)
  })

  test('the bridge holds a locked request through the popup', () => {
    expect(read('electron/httpServer.ts')).toMatch(/holdLockedRequest\(requestSite\(headers\)\)/)
  })

  test('the page asks where before bringing the window forward, and the setting defaults on', () => {
    expect(read('src/lib/hooks/useWalletService.ts')).toMatch(/requestApprovalFocus\(onFocusRequested\)/)
    expect(read('src/lib/hooks/useWalletService.ts')).toMatch(/if \(releaseApprovalFocus\(\)\) return/)
    expect(read('electron/tray.ts')).toMatch(/approvalPopup: stored\.approvalPopup !== false/)
    expect(read('src/lib/components/paymentAuth/usePaymentAuth.tsx')).toMatch(/moveApprovalsToApp\(onFocusRequested\)/)
  })
})
