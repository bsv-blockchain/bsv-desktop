/**
 * macOS certificate trust (electron/sslCert.ts): this account first; the whole Mac only after the
 * person agrees to it, having read why; a dismissed password prompt never escalates.
 *
 * `security` and `osascript` are stand-ins that record what was run and answer as scripted, and
 * the explanation is answered through the native-dialog fallback (no page in tests).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import os from 'os'

const calls: string[][] = []
let answers: Record<string, () => { error?: { message: string, stderr?: string } }> = {}
const dialogAnswers: number[] = []
const dialogs: string[] = []

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir() },
  dialog: { showMessageBox: vi.fn(async (_w: unknown, options?: { message?: string }) => { const o = (options ?? _w) as { message?: string }; dialogs.push(o.message ?? ''); return { response: dialogAnswers.shift() ?? 1, checkboxChecked: false } }) },
  clipboard: { writeText: () => {} },
  BrowserWindow: class {},
  net: { request: () => { throw new Error('no probe in tests') } },
}))

vi.mock('child_process', () => ({
  execFile: (file: string, args: string[], cb: (err: Error | null, out?: { stdout: string, stderr: string }) => void) => {
    calls.push([file, ...args])
    const key = file === 'osascript' ? 'osascript' : `${file} ${args[0]}${args.includes('-d') ? ' -d' : ''}`
    const result = answers[key]?.() ?? {}
    if (result.error) { const err = Object.assign(new Error(result.error.message), { stderr: result.error.stderr ?? '' }); cb(err) } else cb(null, { stdout: '', stderr: '' })
  },
}))

const { trustForThisUser, trustForThisMac, installOnMac, registerCertTrustUi } = await import('../electron/sslCert')
const quiet = { log: () => {} }

beforeEach(() => { calls.length = 0; answers = {}; dialogAnswers.length = 0; dialogs.length = 0 })

describe('trusting for this account', () => {
  it('imports, then trusts in the user domain: no administrator, no System keychain', async () => {
    const r = await trustForThisUser('/tmp/server.crt', { ...quiet, isTrusted: async () => false })
    expect(r.outcome).toBe('trusted')
    expect(calls.map(c => c.slice(0, 2).join(' '))).toEqual(['security add-certificates', 'security add-trusted-cert'])
    expect(calls[1]).not.toContain('-d')
    expect(calls.flat().join(' ')).not.toMatch(/System\.keychain|osascript/)
  })

  it('a certificate already in the keychain is fine', async () => {
    answers['security add-certificates'] = () => ({ error: { message: 'Command failed', stderr: 'security: /tmp/server.crt: already in /Users/x/Library/Keychains/login.keychain-db' } })
    expect((await trustForThisUser('/tmp/server.crt', { ...quiet, isTrusted: async () => false })).outcome).toBe('trusted')
  })

  it('a dismissed password prompt is "cancelled", not a reason to ask an administrator', async () => {
    answers['security add-trusted-cert'] = () => ({ error: { message: 'Command failed', stderr: 'SecTrustSettingsSetTrustSettings: The authorization was canceled by the user.' } })
    const r = await trustForThisUser('/tmp/server.crt', { ...quiet, isTrusted: async () => false })
    expect(r.outcome).toBe('cancelled')
  })

  it('an error after which the store trusts it anyway counts as trusted', async () => {
    answers['security add-trusted-cert'] = () => ({ error: { message: 'Command failed', stderr: 'SecCertificateAddToKeychain: The specified item already exists in the keychain.' } })
    expect((await trustForThisUser('/tmp/server.crt', { ...quiet, isTrusted: async () => true })).outcome).toBe('trusted')
  })

  it('a real failure says why (for the log)', async () => {
    answers['security add-trusted-cert'] = () => ({ error: { message: 'Command failed', stderr: 'The authorization was denied since no user interaction was possible.' } })
    const r = await trustForThisUser('/tmp/server.crt', { ...quiet, isTrusted: async () => false })
    expect(r).toMatchObject({ outcome: 'failed' })
    expect(r.detail).toMatch(/no user interaction/)
  })
})

describe('trusting for this Mac', () => {
  it('runs as this user in the admin trust domain (macOS asks for an administrator), never through osascript', async () => {
    const r = await trustForThisMac('/tmp/a path; rm -rf ~/x.crt', quiet)
    expect(r.outcome).toBe('trusted')
    expect(calls).toEqual([['security', 'add-trusted-cert', '-d', '-r', 'trustRoot', '-p', 'ssl', '/tmp/a path; rm -rf ~/x.crt']])
  })
  it('a cancelled administrator prompt is "cancelled"', async () => {
    answers['security add-trusted-cert -d'] = () => ({ error: { message: 'x', stderr: 'The authorization was canceled by the user.' } })
    expect((await trustForThisMac('/tmp/x.crt', quiet)).outcome).toBe('cancelled')
  })
})

describe('the whole flow, explained first', () => {
  it('"Not now" on the first sheet runs nothing', async () => {
    dialogAnswers.push(1)
    expect(await installOnMac('/tmp/x.crt')).toBe('declined')
    expect(calls).toEqual([])
  })

  it('this account works: no administrator step, no second sheet', async () => {
    dialogAnswers.push(0)
    expect(await installOnMac('/tmp/x.crt')).toBe('installed')
    expect(dialogs).toHaveLength(1)
    expect(calls.some(c => c.includes('-d'))).toBe(false)
  })

  it('the person cancels macOS\'s password prompt: stop there', async () => {
    dialogAnswers.push(0)
    answers['security add-trusted-cert'] = () => ({ error: { message: 'x', stderr: 'The authorization was canceled by the user.' } })
    expect(await installOnMac('/tmp/x.crt')).toBe('declined')
    expect(dialogs).toHaveLength(1)
    expect(calls.some(c => c.includes('-d'))).toBe(false)
  })

  it('this account fails: the administrator step is explained, and only runs if they agree', async () => {
    answers['security add-trusted-cert'] = () => ({ error: { message: 'x', stderr: 'no user interaction was possible' } })
    answers['security verify-cert'] = () => ({ error: { message: 'not trusted' } })
    dialogAnswers.push(0, 1) // trust → (fails) → "Not now" on the explanation
    expect(await installOnMac('/tmp/x.crt')).toBe('declined')
    expect(dialogs[1]).toMatch(/this Mac/)
    expect(calls.some(c => c.includes('-d'))).toBe(false)

    calls.length = 0; dialogs.length = 0
    dialogAnswers.push(0, 0) // trust → (fails) → agree on the explanation
    expect(await installOnMac('/tmp/x.crt')).toBe('installed')
    expect(calls.at(-1)).toEqual(['security', 'add-trusted-cert', '-d', '-r', 'trustRoot', '-p', 'ssl', '/tmp/x.crt'])
    expect(calls.some(c => c[0] === 'osascript')).toBe(false)
  })
})

describe('the in-app sheet that explains the ask', () => {
  it('only a trusted caller (the main window\'s top frame) may register as it', async () => {
    const handlers = new Map<string, (event: any, ...args: any[]) => any>()
    const main = { id: 'main' }
    registerCertTrustUi({ handle: (c: string, h: any) => { handlers.set(c, h) } } as any, event => event.sender === main)
    expect(await handlers.get('cert-ui:ready')!({ sender: { id: 'frame' } })).toBe(false)
    expect(await handlers.get('cert-ui:ready')!({ sender: main })).toBe(true)
    // An answer from the refused caller is ignored.
    expect(await handlers.get('cert-ui:answer')!({ sender: { id: 'frame' } }, { id: 1, yes: true })).toBe(false)
  })
})
