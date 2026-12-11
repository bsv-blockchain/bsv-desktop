/**
 * Settings and notes beside a wallet data file (electron/wallet-portability/settingsSidecar.ts and
 * its IPC): written only next to the wallet file just saved through the dialog, picked up and kept
 * when a wallet file is opened, and listed with that file.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const handlers = new Map<string, (...args: any[]) => Promise<unknown>>()
const dialog = { showOpenDialog: vi.fn(), showSaveDialog: vi.fn(), showMessageBox: vi.fn() }
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, handler: (...args: any[]) => Promise<unknown>) => handlers.set(channel, handler) },
  dialog,
}))

const { registerWalletPortabilityIpc } = await import('../electron/wallet-portability/ipc')
const { sidecarPathFor, readSidecarNear, RecentExport, SIDECAR_WINDOW_MS, writeSidecar } = await import('../electron/wallet-portability/settingsSidecar')

const SETTINGS = JSON.stringify({ format: 'bsv-browser-settings', version: 1, createdAt: '2026-12-07T00:00:00.000Z', ciphertext: 'AAAA' })
let dir: string

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'localdata-sidecar-')) })
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }) })

describe('settings file beside a wallet file', () => {
  it('takes the wallet file\'s name with its own ending', () => {
    expect(sidecarPathFor('/x/wallet-data.brc39')).toBe(path.join('/x', 'wallet-data.bsvsettings'))
    expect(sidecarPathFor('/x/backup.BRC38')).toBe(path.join('/x', 'backup.bsvsettings'))
    expect(sidecarPathFor('/x/plain')).toBe(path.join('/x', 'plain.bsvsettings'))
  })

  it('writes only settings-shaped text, and reads it back', () => {
    const wallet = path.join(dir, 'wallet-data.brc39')
    expect(() => writeSidecar(wallet, 'not settings')).toThrow()
    expect(writeSidecar(wallet, SETTINGS)).toBe('wallet-data.bsvsettings')
    expect(readSidecarNear(wallet)).toBe(SETTINGS)
    expect(readSidecarNear(path.join(dir, 'other.brc39'))).toBeUndefined()
    expect(fs.readdirSync(dir).filter(name => name.endsWith('.partial'))).toEqual([])
  })

  it('accepts one write per export, and only soon after it', () => {
    let now = 0
    const recent = new RecentExport(() => now)
    recent.remember('/a.brc39')
    expect(recent.take()).toBe('/a.brc39')
    expect(recent.take()).toBeUndefined()
    recent.remember('/b.brc39'); now = SIDECAR_WINDOW_MS + 1
    expect(recent.take()).toBeUndefined()
  })
})

describe('wallet data IPC with settings', () => {
  const mainFrame = {}
  const webContents = { mainFrame, send: vi.fn() }
  const window = { webContents, isDestroyed: () => false }
  const event = { sender: webContents, senderFrame: mainFrame }
  const id = 'a'.repeat(32)
  let repo: any
  let service: any

  beforeEach(() => {
    handlers.clear()
    repo = {
      directory: path.join(dir, 'repo'),
      list: vi.fn(async () => [{ id, fileName: 'wallet-data.brc39', createdAt: '1' }]),
      import: vi.fn(async () => ({ id, fileName: 'wallet-data.brc39', state: 'ready' })),
    }
    fs.mkdirSync(repo.directory)
    service = { repository: repo, exportSnapshot: vi.fn(async () => {}) }
    registerWalletPortabilityIpc(() => window as any, async () => service)
  })
  const call = (action: string, data: unknown = {}) => handlers.get('wallet-data:call')!(event, action, data)

  it('refuses a settings write before a wallet file was saved', async () => {
    await expect(call('saveSettings', { text: SETTINGS })).rejects.toThrow('Save the wallet file first')
  })

  it('writes settings beside the wallet file the person just saved', async () => {
    const destination = path.join(dir, 'my-wallet.brc39')
    dialog.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: destination })
    await expect(call('exportSnapshot', { id, digest: 'f'.repeat(64), password: 'long enough passphrase' })).resolves.toBe(true)
    await expect(call('saveSettings', { text: SETTINGS })).resolves.toBe('my-wallet.bsvsettings')
    expect(fs.readFileSync(path.join(dir, 'my-wallet.bsvsettings'), 'utf8')).toBe(SETTINGS)
    // once only
    await expect(call('saveSettings', { text: SETTINGS })).rejects.toThrow()
  })

  it('keeps the settings that came with an opened wallet file, and lists the file with them', async () => {
    const file = path.join(dir, 'wallet-data.brc39')
    fs.writeFileSync(file, 'archive')
    fs.writeFileSync(path.join(dir, 'wallet-data.bsvsettings'), SETTINGS)
    dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [file] })
    await expect(call('import', { password: '' })).resolves.toMatchObject({ id, hasSettings: true })
    await expect(call('list')).resolves.toEqual([expect.objectContaining({ id, hasSettings: true })])
    await expect(call('settings', { id })).resolves.toBe(SETTINGS)
    await expect(call('settings', { id: '../../etc' })).rejects.toThrow()
  })

  it('keeps them even when the wallet file needs its passphrase again', async () => {
    const file = path.join(dir, 'wallet-data.brc39')
    fs.writeFileSync(file, 'archive')
    fs.writeFileSync(path.join(dir, 'wallet-data.bsvsettings'), SETTINGS)
    // The failed import kept its file as a new job (to retry with the right passphrase).
    repo.list.mockResolvedValueOnce([])
    repo.import.mockRejectedValueOnce(new Error('wrong passphrase'))
    dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [file] })
    await expect(call('import', { password: 'nope' })).rejects.toThrow('wrong passphrase')
    await expect(call('settings', { id })).resolves.toBe(SETTINGS)
  })

  it('never gives the settings to an older file of the same name when the import kept nothing', async () => {
    const file = path.join(dir, 'wallet-data.brc39')
    fs.writeFileSync(file, 'archive')
    fs.writeFileSync(path.join(dir, 'wallet-data.bsvsettings'), SETTINGS)
    // `id` is last week's wallet-data.brc39; this import fails before it keeps a job of its own.
    repo.import.mockRejectedValueOnce(new Error('unreadable file'))
    dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [file] })
    await expect(call('import', { password: '' })).rejects.toThrow('unreadable file')
    await expect(call('settings', { id })).resolves.toBeNull()
  })

  it('lists files without settings unchanged', async () => {
    await expect(call('list')).resolves.toEqual([{ id, fileName: 'wallet-data.brc39', createdAt: '1' }])
  })
})
