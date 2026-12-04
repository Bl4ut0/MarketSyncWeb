import { describe, expect, it } from 'vitest';
import { areDisenchantValuesShown, isDisenchantTableApproximate } from '../src/lib/disenchant.js';

// Forever disenchant values are estimates from the Classic table, so they are a
// Beta feature on the website as in the addon: hidden until the viewer opts in.
describe('Forever disenchant values are Beta', () => {
  it('hides Forever values unless Beta is on', () => {
    expect(isDisenchantTableApproximate('forever')).toBe(true);
    expect(areDisenchantValuesShown('forever', false)).toBe(false);
    expect(areDisenchantValuesShown('forever', true)).toBe(true);
  });

  it('always shows values for editions with their own table', () => {
    for (const flavor of ['classic', 'classicEra', 'anniversary'] as const) {
      expect(areDisenchantValuesShown(flavor, false)).toBe(true);
    }
  });
});
