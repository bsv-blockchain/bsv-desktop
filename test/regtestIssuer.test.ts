import { afterEach, describe, expect, it, vi } from 'vitest'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'
import { issuerPairing, issuerRequestAllowed, startRegtestIssuer } from '../electron/regtestIssuer'

vi.mock('electron', () => ({ app: { isPackaged: false, setPath: vi.fn() } }))

const origin = 'http://127.0.0.1:17465'
const id = 'a'.repeat(64)
const pairUrl = origin + '/Issuer.html#' + id

describe('isolated regtest issuer', () => {
  it('branches before normal wallet startup and never routes a packaged launch to QA', () => {
    const source = readFileSync(new URL('../electron/main.ts', import.meta.url), 'utf8')
    expect(source).toMatch(/if \(!isPackaged && process.env.EPIC_ISSUER_PAIR_FILE !== undefined\) \{\s*startRegtestIssuer\(isDev\)/)
    expect(source.indexOf('startRegtestIssuer(isDev)')).toBeLessThan(source.indexOf('applyUserDataOverride(app)'))
  })

  it('rejects packaged and dist runs before selecting a wallet directory', async () => {
    vi.stubEnv('EPIC_ISSUER_PAIR_FILE', 'Issuer.url')
    vi.stubEnv('WALLET_WORK', 'work')
    try {
      await expect(startRegtestIssuer(false)).rejects.toThrow('source QA')
      vi.spyOn(app, 'isPackaged', 'get').mockReturnValue(true)
      await expect(startRegtestIssuer(true)).rejects.toThrow('source QA')
      expect(app.setPath).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
      vi.restoreAllMocks()
    }
  })

  describe.skipIf(!process.getuid)('private pairing', () => {
    let work: string
    function pair(text = pairUrl) {
      work = realpathSync(mkdtempSync(join(tmpdir(), 'epic-issuer-')))
      const dir = join(work, 'paired')
      mkdirSync(dir, { mode: 0o700 })
      const file = join(dir, 'Issuer.url')
      writeFileSync(file, text, { mode: 0o600 })
      return file
    }
    afterEach(() => { if (work) rmSync(work, { recursive: true, force: true }) })

    it('persists the same isolated wallet across restarts', () => {
      const file = pair()
      const first = issuerPairing(work, file)
      expect(first).toEqual({ data: join(work, 'bsv-desktop-regtest'), url: pairUrl })
      expect(issuerPairing(work, file)).toEqual(first)
    })

    it('rejects exposed or redirected pairing files and profile directories', () => {
      const file = pair()
      chmodSync(file, 0o644)
      expect(() => issuerPairing(work, file)).toThrow('private')
      chmodSync(file, 0o600)
      const link = join(work, 'Issuer.url')
      symlinkSync(file, link)
      expect(() => issuerPairing(work, link)).toThrow('private')
      symlinkSync(join(work, 'paired'), join(work, 'bsv-desktop-regtest'))
      expect(() => issuerPairing(work, file)).toThrow('profile')
      expect(() => issuerPairing(join(work, 'paired'), link)).toThrow('private')
    })

    it.each([pairUrl.replace('Issuer', 'Desktop'), pairUrl.slice(0, -1), pairUrl.replace('17465', '17466')])(
      'rejects another role, invalid token or another overlay',
      url => {
        const file = pair(url)
        expect(() => issuerPairing(work, file)).toThrow('Invalid issuer')
      }
    )
  })

  it('limits TTN observations to the isolated issuer session', () => {
    const url = origin + '/epic-overlay/observed/' + id
    expect(issuerRequestAllowed(url, 'GET', true)).toBe(true)
    expect(issuerRequestAllowed(url, 'GET')).toBe(false)
    expect(issuerRequestAllowed(url + '?test', 'GET', true)).toBe(false)
    expect(issuerRequestAllowed(url, 'POST', true)).toBe(false)
  })

  it('permits only paired assets, chain and regtest overlay requests', () => {
    for (const path of ['Issuer.html', 'Issuer.js', 'epic-overlay/network', 'epic-overlay/live/' + id + '/0', 'epic-overlay/spender/' + id]) {
      expect(issuerRequestAllowed(origin + '/' + path, 'GET')).toBe(true)
      expect(issuerRequestAllowed(origin + '/' + path, 'POST')).toBe(false)
    }
    for (const path of ['chain', 'epic-overlay/lookup', 'epic-overlay/submit']) {
      expect(issuerRequestAllowed(origin + '/' + path, 'POST')).toBe(true)
      expect(issuerRequestAllowed(origin + '/' + path, 'GET')).toBe(false)
    }
    for (const url of ['https://example.com/Issuer.js', 'file:///Issuer.js', 'http://127.0.0.1:17466/Issuer.js',
      origin + '/Issuer.js?x=1', origin + '/Desktop.js', origin + '/epic-overlay/live/invalid/0']) {
      expect(issuerRequestAllowed(url, 'GET')).toBe(false)
    }
  })
})
