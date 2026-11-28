import { describe, expect, it } from 'vitest';

import { FULL_SCREEN_TEXT_BOX } from '../../shared/theme-look';
import { textBoxSchema, themeSchema } from './api-schemas';

const THEME = {
  id: '6f1c2b0a-8d0e-4f3a-9b5e-2a1d3c4b5e6f',
  workspaceId: 'workspace',
  name: 'Sunday',
  background: 'solid',
  backgroundColor: '#000000',
  textColor: '#ffffff',
  font: 'sans',
  textScale: 100,
  textAlign: 'center',
  backgroundMediaId: null,
  isDefault: false,
  syncVersion: 1,
  createdAt: '2026-11-28T00:00:00.000Z',
  updatedAt: '2026-11-28T00:00:00.000Z',
};
const LOWER_THIRD = {
  left: 5,
  top: 66,
  width: 90,
  height: 30,
  verticalAlign: 'bottom',
};

describe('themeSchema', () => {
  it('keeps a theme’s text box', () => {
    expect(
      themeSchema.parse({ ...THEME, textBox: LOWER_THIRD }).textBox,
    ).toEqual(LOWER_THIRD);
  });

  it('fits a theme stored before text boxes existed to the whole screen', () => {
    expect(themeSchema.parse(THEME).textBox).toEqual(FULL_SCREEN_TEXT_BOX);
    expect(
      themeSchema.parse({ ...THEME, textBox: { ...LOWER_THIRD, top: 90 } })
        .textBox,
    ).toEqual(FULL_SCREEN_TEXT_BOX);
  });
});

describe('textBoxSchema', () => {
  it('refuses a box off the screen, too small, fractional or with extra fields', () => {
    for (const box of [
      { ...LOWER_THIRD, left: 20 },
      { ...LOWER_THIRD, top: 80 },
      { ...LOWER_THIRD, width: 9 },
      { ...LOWER_THIRD, left: 1.5 },
      { ...LOWER_THIRD, verticalAlign: 'centre' },
      { ...LOWER_THIRD, colour: '#fff' },
    ]) {
      expect(textBoxSchema.safeParse(box).success).toBe(false);
    }
    expect(textBoxSchema.safeParse(LOWER_THIRD).success).toBe(true);
  });
});
