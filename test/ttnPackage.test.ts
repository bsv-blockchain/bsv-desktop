import { describe, expect, it, vi } from 'vitest';
import { bridgeRequest, createDepositReader } from '../qa/ttn/transport';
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
  it('limits the one-time test prompt to the native TTN transfer in a private build', async () => {
    const spend = {originator:'transfer.color.local', description:'Send TTN 1Color units'};
    vi.stubEnv('VITE_COLOR_TTN', '1');
    try {
      for (const origin of ['https://studio.example.org', null]) {
        vi.resetModules();
        vi.doMock('../electron/ttnPackage', () => ({ttnStudioOrigin:origin}));
        const {isNativeTtnSpend} = await import('../integrations/color-ttn/bridge');
        expect(isNativeTtnSpend('ttn', spend)).toBe(!!origin);
        expect(isNativeTtnSpend('main', spend)).toBe(false);
        expect(isNativeTtnSpend('test', spend)).toBe(false);
        expect(isNativeTtnSpend('ttn', {...spend,originator:'transfer.color.local.example'})).toBe(false);
        expect(isNativeTtnSpend('ttn', {...spend,description:'Increase spending limit'})).toBe(false);
        expect(isNativeTtnSpend('ttn', {...spend,description:'Issue TTN 1Color units'})).toBe(false);
        vi.doUnmock('../electron/ttnPackage');
      }
    } finally {
      vi.doUnmock('../electron/ttnPackage');
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
  it('bounds receipt requests and rejects missing time, cached and oversized answers', async () => {
    const coin = {txid:'ab'.repeat(32), script:'76a914'+'aa'.repeat(20)+'88ac',
      amount:25, height:200, index:0, tip:250, hash:'cd'.repeat(32)};
    const base = 'https://test.invalid';
    const tip = JSON.stringify({chain:'teratestnet', blocks:coin.tip, bestblockhash:coin.hash});
    const provider = vi.fn(async () => new Response(tip, {headers:{Date:new Date().toUTCString()}}));
    const read = createDepositReader(provider, base);
    for (const wrong of [{txid:'1'}, {script:'../../'}, {index:-1}, {height:0}, {tip:100}, {amount:0}])
      expect(await read({...coin, ...wrong})).toBe(false);
    expect(provider).not.toHaveBeenCalled();
    provider.mockResolvedValueOnce(new Response(tip));
    provider.mockResolvedValueOnce(new Response(tip, {headers:{Date:new Date().toUTCString(), Age:'30'}}));
    provider.mockResolvedValueOnce(new Response(tip.padEnd(256 * 1024 + 1), {headers:{Date:new Date().toUTCString()}}));
    for (let i=0; i<3; i++) expect(await read(coin)).toBe(false);
    expect(provider).toHaveBeenCalledTimes(3);
    provider.mockRejectedValue(new Error('offline'));
    const concurrent = read(coin);
    expect(await read(coin)).toBe(false);
    expect(await concurrent).toBe(false);
    for (let i=0; i<8; i++) expect(await read(coin)).toBe(false);
    expect(provider).toHaveBeenCalledTimes(6);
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
