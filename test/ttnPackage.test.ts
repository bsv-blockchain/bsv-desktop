import { describe, expect, it, vi } from 'vitest';
import { bridgeRequest } from '../qa/ttn/transport';
import { ttnStudioOrigin } from '../electron/ttnPackage';

describe('private packaged TTN wallet', () => {
  it('always has a disabled origin in the release source tree', () => {
    expect(ttnStudioOrigin).toBeNull();
  });
  it('starts local TTN onboarding without opening a live inbox, while standard builds keep their defaults', async () => {
    for (const target of ['https://studio.example.org', null]) {
      vi.resetModules();
      vi.doMock('../electron/ttnPackage', () => ({ ttnStudioOrigin: target }));
      try {
        const config = await import('../src/lib/config');
        expect(config.DEFAULT_CHAIN).toBe(target ? 'ttn' : 'main');
        expect(config.DEFAULT_USE_MESSAGE_BOX).toBe(!target);
      } finally {
        vi.doUnmock('../electron/ttnPackage');
        vi.resetModules();
      }
    }
  });
  it('accepts only known JSON requests and the binary token submission', () => {
    expect(bridgeRequest('/color-ttn/lookup', '{}').url).toBe('http://127.0.0.1:33281/lookup');
    for (const op of ['lookup', 'issue', 'settle', 'status']) {
      expect(bridgeRequest('/epic-color-ttn/' + op, '{}').url).toBe('http://127.0.0.1:33282/' + op);
    }
    const bytes = new Uint8Array([1, 2]);
    const result = bridgeRequest('/color-ttn/submit', bytes, '["tm_color"]');
    expect(result.body).toBe(bytes);
    expect(result.headers['X-Topics']).toBe('["tm_color"]');
    for (const route of ['/lookup', '/color-ttn/lookup?x=1', '/epic-color-ttn/submit', 'https://example.org/lookup'])
      expect(() => bridgeRequest(route, '{}')).toThrow();
    expect(() => bridgeRequest('/color-ttn/submit', bytes, '["tm_other"]')).toThrow();
    expect(() => bridgeRequest('/color-ttn/submit', new Uint8Array(0), '["tm_color"]')).toThrow();
    expect(() => bridgeRequest('/color-ttn/lookup', '{}', '["tm_color"]')).toThrow();
  });
});
