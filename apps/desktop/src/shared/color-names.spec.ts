import { describe, expect, it } from 'vitest';

import { nearestColorName } from './color-names';

describe('nearestColorName', () => {
  it.each([
    ['#000000', 'Black'],
    ['#ffffff', 'White'],
    ['#000080', 'Navy'],
    ['#0a0a85', 'Navy'],
    ['#e01e2f', 'Red'],
    ['#1a7a30', 'Green'],
    ['#7a0080', 'Purple'],
    ['#FFD700', 'Gold'],
  ])('names %s %s', (hex, name) => {
    expect(nearestColorName(hex)).toBe(name);
  });

  it('names nothing that is not a color', () => {
    expect(nearestColorName('')).toBeNull();
    expect(nearestColorName('#12')).toBeNull();
  });
});
