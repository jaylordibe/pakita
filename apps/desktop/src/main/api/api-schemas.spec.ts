import { describe, expect, it } from 'vitest';

import { FULL_SCREEN_TEXT_BOX } from '../../shared/theme-look';
import { defaultStyleSchema, textBoxSchema } from './api-schemas';

const STYLE = {
  workspaceId: 'workspace',
  kind: 'song',
  textColor: '#ffffff',
  font: 'sans',
  textScale: 100,
  textAlign: 'center',
  backgroundId: null,
  syncVersion: 1,
};
const LOWER_THIRD = {
  left: 5,
  top: 66,
  width: 90,
  height: 30,
  verticalAlign: 'bottom',
};

describe('defaultStyleSchema', () => {
  it('keeps a style’s text box', () => {
    expect(
      defaultStyleSchema.parse({ ...STYLE, textBox: LOWER_THIRD }).textBox,
    ).toEqual(LOWER_THIRD);
  });

  it('reads a value this build does not know as the plainest one', () => {
    const parsed = defaultStyleSchema.parse({
      ...STYLE,
      font: 'comic',
      textAlign: 'justify',
      textBox: { ...LOWER_THIRD, top: 90 },
    });
    expect(parsed).toMatchObject({
      font: 'sans',
      textAlign: 'center',
      textBox: FULL_SCREEN_TEXT_BOX,
    });
  });

  it('refuses a kind of slide this build does not know', () => {
    expect(
      defaultStyleSchema.safeParse({ ...STYLE, kind: 'hymn' }).success,
    ).toBe(false);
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
