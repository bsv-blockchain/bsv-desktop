import { describe, expect, it } from 'vitest'
import { applyAppIconFallback, FALLBACK_APP_ICON } from '../src/lib/utils/appIconFallback'
import { forgetIconFailure, iconFailed, ICON_FAILURE_TTL_MS, rememberIconFailure } from '../src/lib/utils/iconFailures'

describe('applyAppIconFallback', () => {
  it('uses the fallback after an app icon fails', () => {
    const image = { src: 'https://example.com/missing-icon.png' }

    applyAppIconFallback(image)

    expect(image.src).toBe(FALLBACK_APP_ICON)
  })

  it('does not reassign a failed fallback', () => {
    let assignments = 0
    const image = {
      get src() {
        return FALLBACK_APP_ICON
      },
      set src(_value: string) {
        assignments += 1
      }
    }

    applyAppIconFallback(image)

    expect(assignments).toBe(0)
  })
})

describe('icon failures (a missing favicon is not asked for on every visit)', () => {
  const memory = () => { const map = new Map<string, string>(); return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v) } } }
  it('remembers a failed URL for a week, then asks again', () => {
    const store = memory()
    const url = 'https://admin.com/favicon.ico'
    expect(iconFailed(url, store, 1000)).toBe(false)
    rememberIconFailure(url, store, 1000)
    expect(iconFailed(url, store, 1000 + ICON_FAILURE_TTL_MS - 1)).toBe(true)
    expect(iconFailed(url, store, 1000 + ICON_FAILURE_TTL_MS)).toBe(false)
    forgetIconFailure(url, store, 2000)
    expect(iconFailed(url, store, 2000)).toBe(false)
  })
  it('survives a store it cannot read', () => {
    const broken = { getItem: () => '{not json', setItem: () => { throw new Error('full') } }
    expect(iconFailed('x', broken)).toBe(false)
    expect(() => rememberIconFailure('x', broken)).not.toThrow()
  })
})

describe('manifestIcon', () => {
  it('picks the largest non-maskable icon, as an absolute address', async () => {
    const { manifestIcon } = await import('../src/lib/components/AppChip/useAppIdentity')
    const base = 'https://example.app/manifest.json'
    expect(manifestIcon({ icons: [{ src: '/i-192.png', sizes: '192x192' }, { src: 'i-512.png', sizes: '512x512' }, { src: '/m.png', sizes: '1024x1024', purpose: 'maskable' }] }, base)).toBe('https://example.app/i-512.png')
    expect(manifestIcon({ icons: [{ src: 'https://cdn.x/icon.svg' }] }, base)).toBe('https://cdn.x/icon.svg')
    expect(manifestIcon({}, base)).toBeNull()
  })
})
