import { describe, expect, it } from 'vitest';
import { applyVendorHotfixes } from '../src/lib/vendorHotfixes.js';

describe('vendor price hotfixes', () => {
  it('lowers the Forever Felblood Soul Bag to 50 silver and leaves the rest', () => {
    expect(applyVendorHotfixes('forever', { 279271: 80000, 21342: 80000 })).toEqual({ 279271: 5000, 21342: 80000 });
  });

  it('does not add prices or touch other game versions', () => {
    expect(applyVendorHotfixes('forever', {})).toEqual({});
    expect(applyVendorHotfixes('retail', { 279271: 80000 })).toEqual({ 279271: 80000 });
  });
});
