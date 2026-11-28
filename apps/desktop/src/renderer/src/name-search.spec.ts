import { describe, expect, it } from 'vitest';

import { matchesName } from './name-search';

describe('matchesName', () => {
  it('finds a name containing what was typed, whatever its case', () => {
    expect(matchesName('Sunday Service', 'sun')).toBe(true);
    expect(matchesName('Sunday Service', 'SERVICE')).toBe(true);
    expect(matchesName('Sunday Service', '  day ser ')).toBe(true);
    expect(matchesName('Sunday Service', 'evening')).toBe(false);
  });

  it('lists everything while nothing is typed', () => {
    expect(matchesName('Sunday Service', '')).toBe(true);
    expect(matchesName('Sunday Service', '   ')).toBe(true);
  });
});
