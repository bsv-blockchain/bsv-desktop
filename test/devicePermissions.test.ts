/**
 * Device permissions: the app opens only known settings panes (never an arbitrary URL from the
 * page), and asks for the camera only, never the microphone.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ shell: { openExternal: vi.fn(async () => {}) }, systemPreferences: { getMediaAccessStatus: () => 'granted' } }))

const { settingsUrl, registerSystemSettingsIpc } = await import('../electron/systemSettings')
const { limitMediaToCamera } = await import('../electron/webrtcPrivacy')
const { shell } = await import('electron')

describe('system settings panes', () => {
  it('maps each pane to the right place on macOS and Windows, and to nothing on Linux', () => {
    expect(settingsUrl('local-network', 'darwin')).toBe('x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork')
    expect(settingsUrl('camera', 'darwin')).toContain('Privacy_Camera')
    expect(settingsUrl('camera', 'win32')).toBe('ms-settings:privacy-webcam')
    expect(settingsUrl('firewall', 'win32')).toBe('windowsdefender://network')
    expect(settingsUrl('notifications', 'linux')).toBeNull()
  })

  it('opens only listed panes, and only for the app window', async () => {
    const handlers = new Map<string, (event: any, ...args: any[]) => any>()
    registerSystemSettingsIpc({ handle: (channel: string, handler: any) => { handlers.set(channel, handler) } } as any, event => event.trusted === true)
    const open = handlers.get('system:open-settings')!
    expect(await open({ trusted: true }, 'https://evil.example')).toBe(false)
    expect(await open({ trusted: false }, 'camera')).toBe(false)
    vi.mocked(shell.openExternal).mockClear()
    if (process.platform === 'darwin' || process.platform === 'win32') {
      expect(await open({ trusted: true }, 'camera')).toBe(true)
      expect(vi.mocked(shell.openExternal).mock.calls[0][0]).toBe(settingsUrl('camera'))
    }
  })
})

describe('media requests', () => {
  it('allows the camera alone, never the microphone', () => {
    let handler: any
    limitMediaToCamera({ setPermissionRequestHandler: (h: any) => { handler = h } })
    const ask = (permission: string, details: object) => { let answer: boolean | undefined; handler(null, permission, (granted: boolean) => { answer = granted }, details); return answer }
    expect(ask('media', { mediaTypes: ['video'] })).toBe(true)
    expect(ask('media', { mediaTypes: ['audio'] })).toBe(false)
    expect(ask('media', { mediaTypes: ['video', 'audio'] })).toBe(false)
    expect(ask('media', {})).toBe(false)
    expect(ask('clipboard-sanitized-write', {})).toBe(true)
  })
})
