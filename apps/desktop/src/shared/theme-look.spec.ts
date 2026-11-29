import { describe, expect, it } from 'vitest';

import {
  themeBackgroundValues,
  themeFontValues,
  themeTextVerticalAlignValues,
} from './api/enums';
import {
  backgroundLookOf,
  backgroundStyle,
  BLACK_BACKGROUND,
  DEFAULT_THEME_LOOK,
  FULL_SCREEN_TEXT_BOX,
  stillOf,
  swatchStyle,
  textBoxStyle,
  textStyle,
} from './theme-look';

describe('the drawing of a theme and of a background', () => {
  it('draws every font and gradient the API allows', () => {
    for (const font of themeFontValues) {
      expect(
        textStyle({ ...DEFAULT_THEME_LOOK, font }).fontFamily,
      ).toBeTruthy();
    }
    for (const gradient of themeBackgroundValues) {
      if (gradient === 'solid') continue;
      expect(
        backgroundStyle({
          ...BLACK_BACKGROUND,
          kind: 'gradient',
          gradient,
        }),
      ).toMatch(/^linear-gradient/);
    }
  });

  it('uses the colour for a solid background, and under an image or video', () => {
    expect(backgroundStyle({ ...BLACK_BACKGROUND, color: '#123456' })).toBe(
      '#123456',
    );
    expect(
      backgroundStyle({
        ...BLACK_BACKGROUND,
        kind: 'video',
        color: '#222222',
        videoUrl: 'pakita-media://files/a.mp4',
      }),
    ).toBe('#222222');
  });
});

describe('textBoxStyle', () => {
  it('places the box in percent of the stage, the text where the theme says', () => {
    const lowerThird = {
      left: 5,
      top: 66,
      width: 90,
      height: 30,
      verticalAlign: 'bottom' as const,
    };
    expect(
      textBoxStyle({ ...DEFAULT_THEME_LOOK, textBox: lowerThird }),
    ).toEqual({
      left: '5%',
      top: '66%',
      width: '90%',
      height: '30%',
      textPlacement: 'end',
    });
  });

  it('places the text for every vertical alignment the API allows', () => {
    const placements = themeTextVerticalAlignValues.map(
      (verticalAlign) =>
        textBoxStyle({
          ...DEFAULT_THEME_LOOK,
          textBox: { ...FULL_SCREEN_TEXT_BOX, verticalAlign },
        }).textPlacement,
    );
    expect(placements).toEqual(['start', 'center', 'end']);
  });

  it('fits the built-in look to the whole screen less a 5% margin', () => {
    expect(textBoxStyle(DEFAULT_THEME_LOOK)).toMatchObject({
      left: '5%',
      top: '5%',
      width: '90%',
      height: '90%',
      textPlacement: 'center',
    });
  });
});

describe('a saved background on this laptop', () => {
  const background = (kind: 'solid' | 'gradient' | 'image' | 'video') => ({
    id: 'background',
    workspaceId: 'workspace',
    name: 'Moving',
    kind,
    color: '#102030',
    gradient: kind === 'gradient' ? ('dusk' as const) : null,
    mediaId: kind === 'image' || kind === 'video' ? 'media' : null,
    syncVersion: 1,
    createdAt: '',
    updatedAt: '',
  });
  const sha = 'a'.repeat(64);

  it('draws a held video or image, and only the colour without one', () => {
    const video = backgroundLookOf(background('video'), {
      kind: 'video',
      url: `pakita-media://files/${sha}.mp4`,
    });
    expect(video).toMatchObject({
      videoUrl: `pakita-media://files/${sha}.mp4`,
      imageUrl: null,
      color: '#102030',
    });
    const image = backgroundLookOf(background('image'), {
      kind: 'image',
      url: `pakita-media://files/${sha}.png`,
    });
    expect(image).toMatchObject({
      imageUrl: `pakita-media://files/${sha}.png`,
      videoUrl: null,
    });
    const notYet = backgroundLookOf(background('video'));
    expect([notYet.videoUrl, notYet.imageUrl]).toEqual([null, null]);
    // A file of the other kind is never drawn.
    expect(
      backgroundLookOf(background('image'), {
        kind: 'video',
        url: `pakita-media://files/${sha}.mp4`,
      }).videoUrl,
    ).toBeNull();
    expect(backgroundLookOf(background('gradient')).gradient).toBe('dusk');
    expect(backgroundLookOf(background('solid')).gradient).toBeNull();
  });

  it('previews the image itself, or the video’s still frame', () => {
    expect(
      stillOf(
        backgroundLookOf(background('image'), {
          kind: 'image',
          url: `pakita-media://files/${sha}.jpg`,
        }),
      ),
    ).toBe(`pakita-media://files/${sha}.jpg`);
    expect(
      stillOf(
        backgroundLookOf(background('video'), {
          kind: 'video',
          url: `pakita-media://files/${sha}.webm`,
        }),
      ),
    ).toBe(`pakita-media://files/${sha}.webp`);
    expect(stillOf(BLACK_BACKGROUND)).toBeNull();
  });
});

describe('swatchStyle', () => {
  it('covers the swatch with the still frame, over the color', () => {
    expect(
      swatchStyle({
        ...BLACK_BACKGROUND,
        kind: 'image',
        color: '#102030',
        imageUrl: 'pakita-media://files/abc.png',
      }),
    ).toEqual({
      background:
        'url("pakita-media://files/abc.png") center / cover no-repeat, #102030',
    });
  });

  it('is the color alone without a still frame', () => {
    expect(swatchStyle({ ...BLACK_BACKGROUND, color: '#102030' })).toEqual({
      background: '#102030',
    });
  });
});
