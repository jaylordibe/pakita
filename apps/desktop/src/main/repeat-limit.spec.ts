import { expect, it } from 'vitest';

import { RepeatLimit } from './repeat-limit';

it('allows a few in a row, then none until the first has aged out', () => {
  const limit = new RepeatLimit(3, 60_000);
  expect([0, 1_000, 2_000].map((now) => limit.isAllowed(now))).toEqual([
    true,
    true,
    true,
  ]);
  expect(limit.isAllowed(59_999)).toBe(false);
  expect(limit.isAllowed(60_000)).toBe(true);
  expect(limit.isAllowed(60_001)).toBe(false);
});
