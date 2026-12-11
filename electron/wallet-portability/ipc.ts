import { dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { WalletPortabilityService } from './service.js'
import { newArchiveId } from './repository.js'
import { type ArchiveChain, PortabilityError } from './schema.js'
import { WalletDataBindings } from './bindings.js'
import { hasRetainedSidecar, readRetainedSidecar, readSidecarNear, RecentExport, retainSidecar, writeSidecar } from './settingsSidecar.js'

const string = (value: unknown, max = 4096): string => {
  if (typeof value !== 'string' || value.length > max) throw new Error('Invalid wallet file request')
  return value
}
const chain = (value: unknown): ArchiveChain => {
  if (value !== 'main' && value !== 'test' && value !== 'ttn' && value !== 'tstn') throw new Error('Invalid wallet network')
  return value
}
export function registerWalletPortabilityIpc(getWindow: () => BrowserWindow | null, getService: () => Promise<WalletPortabilityService>, bindings = new WalletDataBindings()): void {
  // The wallet's own export, so its settings file can be written beside it (settingsSidecar.ts).
  const recentExport = new RecentExport()
  // A file picked first ('pick'), opened with its passphrase next ('import' with its token).
  // Only paths the person chose in the dialog, held by a random token, a few at a time.
  const picked = new Map<string, string>()
  const trusted = (event: IpcMainInvokeEvent) => {
    const window = getWindow()
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('Wallet file operations require the wallet window')
    return window
  }
  ipcMain.handle('wallet-data:call', async (event, action: string, raw: unknown) => {
    const window = trusted(event)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid wallet file request')
    const data = raw as Record<string, any>
    // Every login looks up its binding; keep that off the archive repository.
    if (action === 'binding') return bindings.get(string(data.identity, 66), chain(data.chain))
    const service = await getService(), repo = service.repository
    const report = (message: string) => { if (!window.isDestroyed()) window.webContents.send('wallet-data:progress', message) }
    const saveDestination = async (name: string) => {
      const selection = await dialog.showSaveDialog(window, { title: 'Save encrypted wallet data', defaultPath: name, filters: [{ name: 'Encrypted wallet data', extensions: ['brc39'] }] })
      return selection.canceled ? undefined : selection.filePath
    }
    switch (action) {
      case 'list': {
        const jobs = await repo.list()
        // Files that came with a settings file beside them say so (`hasSettings`).
        return Array.isArray(jobs) ? jobs.map(job => hasRetainedSidecar(repo.directory, job?.id) ? { ...job, hasSettings: true } : job) : jobs
      }
      case 'settings': return readRetainedSidecar(repo.directory, string(data.id, 32))
      case 'saveSettings': {
        // Only beside the wallet file just saved through the dialog, once; never a renderer path.
        const file = recentExport.take()
        if (!file) throw new Error('Save the wallet file first')
        return writeSidecar(file, string(data.text, 16 * 1024 * 1024 * 2))
      }
      case 'cancel': repo.cancel(); return
      case 'preference': {
        const identity = string(data.identity, 66), network = chain(data.chain)
        const bindings = service.host.bindings, binding = bindings.get(identity, network)
        if (typeof data.preferLocal !== 'boolean') throw new Error('Invalid storage preference')
        if (binding) bindings.set(identity, network, { ...binding, preferLocal: data.preferLocal })
        return
      }
      case 'pick': {
        // Choose the file first; the page asks for a passphrase only if it's locked (BRC-39 starts "WDAT").
        const selection = await dialog.showOpenDialog(window, { title: 'Open wallet data file', properties: ['openFile'], filters: [{ name: 'Wallet data', extensions: ['brc39', 'brc38', 'json'] }, { name: 'All files', extensions: ['*'] }] })
        if (selection.canceled || selection.filePaths.length !== 1) return
        const file = selection.filePaths[0]
        let encrypted = false
        try {
          const handle = fs.openSync(file, 'r')
          try { const magic = Buffer.alloc(4); fs.readSync(handle, magic, 0, 4, 0); encrypted = magic.toString('latin1') === 'WDAT' } finally { fs.closeSync(handle) }
        } catch { /* reading it again on import says what's wrong */ }
        const token = newArchiveId()
        picked.set(token, file)
        while (picked.size > 4) picked.delete(picked.keys().next().value as string)
        return { token, fileName: path.basename(file), encrypted }
      }
      case 'import': {
        const password = string(data.password)
        let file: string
        if (typeof data.token === 'string' && picked.has(data.token)) {
          file = picked.get(data.token)!
        } else {
          const selection = await dialog.showOpenDialog(window, { title: 'Open wallet data file', properties: ['openFile'], filters: [{ name: 'Wallet data', extensions: ['brc39', 'brc38', 'json'] }, { name: 'All files', extensions: ['*'] }] })
          if (selection.canceled || selection.filePaths.length !== 1) return
          file = selection.filePaths[0]
        }
        // Settings and notes saved beside the file come along, kept with it (never failing the import).
        const settings = readSidecarNear(file)
        const keep = (id: string | undefined) => { if (!settings || !id) return false; try { retainSidecar(repo.directory, id, settings); return true } catch { return false } }
        // Jobs already listed, so a failed import keeps its settings only with the job it made itself.
        let before: Set<string> | undefined
        if (settings) { try { before = new Set((await repo.list()).map(row => row.id)) } catch { /* then nothing is kept on failure */ } }
        try {
          const job = await repo.import(file, password, report)
          return keep(job?.id) ? { ...job, hasSettings: true } : job
        } catch (error) {
          // A wrong passphrase leaves the file kept to check again ('retry'): its settings stay with it.
          // Never matched by name alone: every export is called wallet-data.brc39 by default.
          if (settings && before) { try { const kept = (await repo.list()).find(row => !before!.has(row.id) && row.fileName === path.basename(file)); keep(kept?.id) } catch { /* nothing kept */ } }
          throw error
        }
      }
      case 'retry': {
        const job = await repo.get(string(data.id, 32))
        return await repo.import(repo.originalPath(job.id), string(data.password), report, job.fileName)
      }
      case 'restore': return await repo.restore(string(data.id, 32), report)
      case 'exportImport': {
        const id = string(data.id, 32), password = string(data.password), destination = await saveDestination('wallet-recovery.brc39')
        if (destination) await repo.exportImport(id, password, destination, report)
        return Boolean(destination)
      }
      case 'exportBefore': {
        const job = await repo.get(string(data.id, 32)), password = string(data.password)
        if (!job.beforeId || !job.beforeDigest) throw new PortabilityError('storage', 'no before-merge recovery point')
        const destination = await saveDestination('wallet-before-merge.brc39')
        if (destination) await service.exportSnapshot(job.beforeId, job.beforeDigest, password, destination, report)
        return Boolean(destination)
      }
      case 'saveOriginal': {
        const job = await repo.get(string(data.id, 32))
        if (job.format !== 'brc39') {
          const answer = await dialog.showMessageBox(window, { type: 'warning', message: 'This file may be unencrypted', detail: 'Anyone with this file may read its wallet history and data. Save it only to a location you trust.', buttons: ['Cancel', 'Save original'], defaultId: 0, cancelId: 0 })
          if (answer.response !== 1) return false
        }
        const result = await dialog.showSaveDialog(window, { title: 'Save original wallet file', defaultPath: path.basename(job.fileName) })
        if (result.canceled || !result.filePath) return false
        const temporary = `${result.filePath}.${newArchiveId()}.partial`
        try { fs.copyFileSync(repo.originalPath(job.id), temporary, fs.constants.COPYFILE_EXCL); fs.chmodSync(temporary, 0o600); fs.renameSync(temporary, result.filePath) }
        finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary) }
        return true
      }
      case 'createCopy': return await service.createCopy(string(data.identity, 66), chain(data.chain), string(data.activeStore, 64))
      case 'copyCall': return await service.copyCall(string(data.id, 32), string(data.method, 64), data.args)
      case 'closeCopy': return await service.closeCopy(string(data.id, 32))
      case 'capture': return await service.capture(string(data.identity, 66), chain(data.chain), data.copyId === undefined ? undefined : string(data.copyId, 32), report)
      case 'exportSnapshot': {
        const id = string(data.id, 32), digest = string(data.digest, 64), password = string(data.password)
        const destination = await saveDestination('wallet-data.brc39')
        if (destination) { await service.exportSnapshot(id, digest, password, destination, report); recentExport.remember(destination) }
        return Boolean(destination)
      }
      case 'prepareMerge': return await service.prepareMerge(string(data.id, 32), string(data.identity, 66), chain(data.chain), string(data.target, 64), data.before === undefined ? undefined : { id: string(data.before.id, 32), digest: string(data.before.digest, 64) }, report)
      case 'finishMerge': return await service.finishMerge(string(data.id, 32), string(data.target, 64))
      case 'activate': return await service.activate(string(data.id, 32), chain(data.chain), data.identity === undefined ? undefined : string(data.identity, 66), report)
      default: throw new Error('Unsupported wallet file operation')
    }
  })
}
