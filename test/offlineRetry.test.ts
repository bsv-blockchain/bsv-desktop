import { describe, expect, it } from 'vitest'
import { checkConnection, nextBannerState } from '../src/lib/components/shell/online'

describe('offline banner: Try again', () => {
  it('any reply counts as connected', async () => {
    expect(await checkConnection('https://example.test', (async () => new Response('', { status: 503 })) as typeof fetch)).toBe(true)
  })
  it('a failed request is still offline', async () => {
    expect(await checkConnection('https://example.test', (async () => { throw new TypeError('Failed to fetch') }) as typeof fetch)).toBe(false)
  })
  it('gives up after the timeout', async () => {
    const hang = ((_url: string, init?: RequestInit) => new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))))) as typeof fetch
    expect(await checkConnection('https://example.test', hang, 20)).toBe(false)
  })
  it('coming back from offline says so', () => {
    expect(nextBannerState('offline', true)).toBe('back-online')
    expect(nextBannerState('online', true)).toBe('online')
  })
})
