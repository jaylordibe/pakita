import { describe, expect, it } from 'vitest';

import { FULL_SCREEN_TEXT_BOX } from '../../shared/theme-look';
import { songSchema, styleSchema, textBoxSchema } from './api-schemas';

const STYLE = {
  id: '5b1f0a0e-6b8e-4c0e-9a53-0c1d2e3f4a5b',
  workspaceId: 'workspace',
  name: 'Songs',
  textColor: '#ffffff',
  font: 'sans',
  textScale: 100,
  textAlign: 'center',
  isSongDefault: true,
  isBibleDefault: false,
  syncVersion: 1,
  createdAt: '',
  updatedAt: '',
};
const LOWER_THIRD = {
  left: 5,
  top: 66,
  width: 90,
  height: 30,
  verticalAlign: 'bottom',
};

describe('styleSchema', () => {
  it('keeps a style’s text box', () => {
    expect(
      styleSchema.parse({ ...STYLE, textBox: LOWER_THIRD }).textBox,
    ).toEqual(LOWER_THIRD);
  });

  it('reads a value this build does not know as the plainest one', () => {
    const parsed = styleSchema.parse({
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
});

describe('songSchema', () => {
  it('reads a song stored before songs had a style as naming none', () => {
    const stored = {
      id: 'song',
      workspaceId: 'workspace',
      title: 'Amazing Grace',
      artist: null,
      isArchived: false,
      syncVersion: 1,
      createdAt: '',
      updatedAt: '',
      sections: [],
      arrangements: [],
    };
    expect(songSchema.parse(stored).styleId).toBeNull();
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
