import { toDateOnly } from './date-only.util';

describe('toDateOnly', () => {
  it.each([
    '2026-03-01',
    '2026-03-01T23:59:00-11:00',
    '2026-03-01T00:30:00+14:00',
  ])('keeps the date written in %s', (value) => {
    expect(toDateOnly(value)).toEqual(new Date('2026-03-01T00:00:00.000Z'));
  });

  it('keeps null (clear) apart from undefined (leave alone)', () => {
    expect(toDateOnly(null)).toBeNull();
    expect(toDateOnly(undefined)).toBeUndefined();
  });
});
