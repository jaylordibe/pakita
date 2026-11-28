import { describe, expect, it } from 'vitest';

import { FULL_SCREEN_TEXT_BOX } from '../../shared/theme-look';
import { moveBox, resizeBox } from './text-box-edit';

const LOWER_THIRD = {
  left: 5,
  top: 66,
  width: 90,
  height: 30,
  verticalAlign: 'bottom' as const,
};

describe('moveBox', () => {
  it('moves by whole percentages and keeps the size', () => {
    expect(moveBox(LOWER_THIRD, -2.4, -10.6)).toEqual({
      ...LOWER_THIRD,
      left: 3,
      top: 55,
    });
  });

  it('stops at every edge of the screen', () => {
    expect(moveBox(LOWER_THIRD, 50, 50)).toMatchObject({ left: 10, top: 70 });
    expect(moveBox(LOWER_THIRD, -50, -90)).toMatchObject({ left: 0, top: 0 });
  });

  it('never puts a narrow box further than the API allows', () => {
    const narrow = { ...LOWER_THIRD, width: 10, height: 10 };
    expect(moveBox(narrow, 100, 100)).toMatchObject({ left: 90, top: 90 });
  });
});

describe('resizeBox', () => {
  it('grows and shrinks from the right and bottom edges, on the screen', () => {
    expect(
      resizeBox(
        LOWER_THIRD,
        { horizontal: 'right', vertical: 'bottom' },
        20,
        20,
      ),
    ).toMatchObject({ left: 5, top: 66, width: 95, height: 34 });
    expect(
      resizeBox(
        LOWER_THIRD,
        { horizontal: 'right', vertical: 'bottom' },
        -95,
        -95,
      ),
    ).toMatchObject({ width: 10, height: 10 });
  });

  it('moves the left and top edges, keeping the opposite edges still', () => {
    expect(
      resizeBox(LOWER_THIRD, { horizontal: 'left', vertical: 'top' }, 10, -16),
    ).toMatchObject({ left: 15, width: 80, top: 50, height: 46 });
    expect(
      resizeBox(LOWER_THIRD, { horizontal: 'left', vertical: 'top' }, -20, 50),
    ).toMatchObject({ left: 0, width: 95, top: 86, height: 10 });
  });

  it('keeps the box inside the limits the API publishes', () => {
    const box = resizeBox(FULL_SCREEN_TEXT_BOX, { horizontal: 'left' }, 99, 0);
    expect(box).toMatchObject({ left: 85, width: 10 });
    expect(box.left + box.width).toBeLessThanOrEqual(100);
  });
});
