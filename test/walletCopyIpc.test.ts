/**
 * Wallet copy's IPC (electron/walletCopy/listener.ts): only the main window's top frame may use it,
 * and `walletCopy:protect` only reports support (the page holds the protection itself).
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { isPackaged: true, getPath: () => '/tmp', getAppPath: () => '/tmp' },
  dialog: { showSaveDialog: vi.fn() },
  powerSaveBlocker: { start: () => 1, stop: () => {} },
  shell: { showItemInFolder: vi.fn() },
}))

const { registerWalletCopyIpc } = await import('../electron/walletCopy/listener')

function harness () {
  const handlers = new Map<string, (event: any, ...args: any[]) => any>()
  const webContents = { isDestroyed: () => false, mainFrame: {}, send: vi.fn() }
  const setContentProtection = vi.fn()
  const win = { isDestroyed: () => false, webContents, setContentProtection }
  const dispose = registerWalletCopyIpc({ ipcMain: { handle: (c: string, h: any) => { handlers.set(c, h) } } as any, getMainWindow: () => win as any, helperBin: null })
  const handle = (channel: string) => handlers.get(channel)!
  return { handle, webContents, setContentProtection, dispose }
}

describe('wallet copy IPC', () => {
  it('answers only the main window\'s top frame', async () => {
    const { handle, webContents, dispose } = harness()
    expect(() => handle('walletCopy:protect')({ sender: webContents, senderFrame: {} }, true)).toThrow('Untrusted')
    expect(() => handle('walletCopy:device-name')({ sender: {}, senderFrame: {} })).toThrow('Untrusted')
    await expect(Promise.resolve().then(() => handle('walletCopy:save-file')({ sender: webContents, senderFrame: {} }, { name: 'x.bsvcopy', data: new Uint8Array([1]) }))).rejects.toThrow('Untrusted')
    dispose()
  })

  it('reports whether the platform can protect the window, and leaves the protection to the page', () => {
    const { handle, webContents, setContentProtection, dispose } = harness()
    expect(handle('walletCopy:protect')({ sender: webContents, senderFrame: webContents.mainFrame }, true)).toBe(process.platform === 'darwin' || process.platform === 'win32')
    expect(setContentProtection).not.toHaveBeenCalled()
    dispose()
  })
})
