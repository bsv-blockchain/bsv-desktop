/**
 * Pause apps (electron/bridgeControl.ts): while paused the bridge refuses every app request with
 * 503 ERR_WALLET_PAUSED and never forwards it, but keeps listening; preflights and the manifest
 * still answer; the state starts resumed and only the main window may change it.
 */
import fs from 'fs'
import path from 'path'
import type { AddressInfo } from 'net'
import type { Server } from 'http'
import express from 'express'
import cors from 'cors'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  BRIDGE_PAUSED_BODY,
  _resetBridgeControlForTests,
  bridgePauseGuard,
  isBridgePaused,
  onBridgePausedChange,
  registerBridgeControlIpc,
  setBridgePaused,
} from '../electron/bridgeControl'

const ROOT = path.resolve(__dirname, '..')

let server: Server
let base: string
let forwarded: string[]

beforeEach(async () => {
  _resetBridgeControlForTests()
  forwarded = []
  // The same order as httpServer.ts: CORS, the guard, body parsing, preflight, manifest, catch-all.
  const app = express()
  app.use(cors({ origin: '*', methods: '*', allowedHeaders: '*', exposedHeaders: '*', credentials: false, preflightContinue: true }))
  app.use(bridgePauseGuard())
  app.use(express.json())
  app.options('*', (_req, res) => { res.sendStatus(200) })
  app.get('/manifest.json', (_req, res) => { res.json({ name: 'BSV Browser' }) })
  app.all('*', (req, res) => { forwarded.push(req.path); res.json({ authenticated: true }) })
  server = await new Promise<Server>(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)) })
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterEach(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()))
  _resetBridgeControlForTests()
})

describe('pause apps', () => {
  test('starts resumed: requests reach the wallet', async () => {
    expect(isBridgePaused()).toBe(false)
    const res = await fetch(`${base}/isAuthenticated`, { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } })
    expect(res.status).toBe(200)
    expect(forwarded).toEqual(['/isAuthenticated'])
  })

  test('paused: every app request gets 503 ERR_WALLET_PAUSED and nothing is forwarded', async () => {
    setBridgePaused(true)
    for (const route of ['/isAuthenticated', '/getVersion', '/createAction', '/waitForAuthentication']) {
      const res = await fetch(`${base}${route}`, { method: 'POST', body: '{"description":"x"}', headers: { 'Content-Type': 'application/json', Origin: 'https://app.example' } })
      expect(res.status).toBe(503)
      expect(res.headers.get('access-control-allow-origin')).toBe('*')
      expect(await res.json()).toEqual(BRIDGE_PAUSED_BODY)
    }
    expect(BRIDGE_PAUSED_BODY).toMatchObject({ status: 'error', code: 'ERR_WALLET_PAUSED', description: 'The wallet is paused. Open BSV Browser to resume.' })
    expect(forwarded).toEqual([])
  })

  test('paused: preflights and the manifest still answer, and the server keeps listening', async () => {
    setBridgePaused(true)
    const pre = await fetch(`${base}/createAction`, { method: 'OPTIONS', headers: { Origin: 'https://app.example', 'Access-Control-Request-Method': 'POST' } })
    expect(pre.status).toBe(200)
    const manifest = await fetch(`${base}/manifest.json`)
    expect(manifest.status).toBe(200)
    expect(server.listening).toBe(true)

    setBridgePaused(false)
    const res = await fetch(`${base}/getVersion`, { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } })
    expect(res.status).toBe(200)
    expect(forwarded).toEqual(['/getVersion'])
  })

  test('listeners hear each change once, and can unsubscribe', () => {
    const seen: boolean[] = []
    const off = onBridgePausedChange(value => seen.push(value))
    setBridgePaused(true)
    setBridgePaused(true)
    setBridgePaused(false)
    off()
    setBridgePaused(true)
    expect(seen).toEqual([true, false])
  })

  test('only true pauses (fails safe on odd input)', () => {
    setBridgePaused('yes' as unknown as boolean)
    expect(isBridgePaused()).toBe(false)
  })
})

describe('IPC', () => {
  function setup() {
    const handlers = new Map<string, (event: any, ...args: any[]) => unknown>()
    const ipcMain = { handle: (channel: string, fn: any) => { handlers.set(channel, fn) } }
    const mainFrame = {}
    const webContents = { mainFrame, send: vi.fn(), isDestroyed: () => false }
    const win = { webContents, isDestroyed: () => false }
    const off = registerBridgeControlIpc({ ipcMain: ipcMain as any, getMainWindow: () => win as any })
    const trusted = { sender: webContents, senderFrame: mainFrame }
    return { handlers, webContents, trusted, off }
  }

  test('get and set from the main window; the page hears every change', async () => {
    const { handlers, webContents, trusted, off } = setup()
    expect(await handlers.get('bridge:get-paused')!(trusted)).toBe(false)
    expect(await handlers.get('bridge:set-paused')!(trusted, true)).toBe(true)
    expect(webContents.send).toHaveBeenCalledWith('bridge:paused-changed', true)
    // A change from elsewhere (the tray) reaches the page too.
    setBridgePaused(false)
    expect(webContents.send).toHaveBeenLastCalledWith('bridge:paused-changed', false)
    off()
  })

  test('refuses other senders and non-boolean values', async () => {
    const { handlers, webContents, off } = setup()
    expect(() => handlers.get('bridge:set-paused')!({ sender: {}, senderFrame: {} }, true)).toThrow(/Untrusted/)
    expect(() => handlers.get('bridge:get-paused')!({ sender: webContents, senderFrame: {} })).toThrow(/Untrusted/)
    expect(() => handlers.get('bridge:set-paused')!({ sender: webContents, senderFrame: webContents.mainFrame }, 'true')).toThrow()
    expect(isBridgePaused()).toBe(false)
    off()
  })
})

describe('httpServer wiring', () => {
  const src = fs.readFileSync(path.join(ROOT, 'electron/httpServer.ts'), 'utf8')
  test('the guard is mounted after CORS and before the body parsers', () => {
    const guard = src.indexOf('app.use(bridgePauseGuard())')
    expect(guard).toBeGreaterThan(src.indexOf('app.use(cors('))
    expect(guard).toBeLessThan(src.indexOf('app.use(express.json('))
  })
  test('checks again before forwarding, and pausing cancels waiting requests', () => {
    expect(src).toMatch(/if \(isBridgePaused\(\)\) \{\s*writePausedRefusal\(res\);/)
    expect(src).toMatch(/onBridgePausedChange\(\(paused\) => \{\s*if \(paused\) cancelPendingForPause\(mainWindow\);/)
    expect(src).toMatch(/'http-request-cancelled', \{ request_id, reason: BRIDGE_PAUSED_CODE \}/)
  })
})
