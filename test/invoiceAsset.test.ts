import { expect, it } from 'vitest';
import { invoiceAsset } from '../integrations/color-ttn/invoiceAsset';

const a = { id: '12'.repeat(32) + '_0', units: 80n };
const b = { id: '34'.repeat(32) + '_0', units: 20n };

it('requires an explicit shared asset for a multi-asset EPIC invoice', () => {
  expect(() => invoiceAsset([], '')).toThrow(/Receive/);
  expect(invoiceAsset([b], '')).toBe(b.id);
  expect(invoiceAsset([a, b], '')).toBeUndefined();
  expect(invoiceAsset([b, a], a.id)).toBe(a.id);
  expect(() => invoiceAsset([b], a.id)).toThrow(/no longer available/);
});
