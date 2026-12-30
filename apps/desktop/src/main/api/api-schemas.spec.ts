import { describe, expect, it } from 'vitest';

import { FULL_SCREEN_TEXT_BOX } from '../../shared/theme-look';
import {
  songSchema,
  styleSchema,
  syncChangesSchema,
  textBoxSchema,
} from './api-schemas';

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

describe('syncChangesSchema', () => {
  const media = (kind: string, name = 'Waves') => ({
    id: '5f0c1f9e-3b1d-4c55-8a52-5a4f6f1f3c01',
    syncVersion: 1,
    isDeleted: false,
    media: {
      id: '5f0c1f9e-3b1d-4c55-8a52-5a4f6f1f3c01',
      workspaceId: 'workspace',
      name,
      kind,
      sha256: 'a'.repeat(64),
      sizeBytes: 1,
      contentType: 'video/mp4',
      width: 1,
      height: 1,
      durationMs: 1,
      syncVersion: 1,
      createdAt: '',
      updatedAt: '',
    },
  });
  const page = (items: unknown[]) => ({
    epoch: 'epoch',
    latestVersion: 1,
    nextCursor: 1,
    hasMore: false,
    songs: [],
    styles: [],
    backgrounds: [],
    media: items,
    playlists: [],
  });

  it('leaves out media of a kind this build does not know, and only that', () => {
    const deleted = { ...media('video'), isDeleted: true, media: null };
    const parsed = syncChangesSchema.parse(
      page([media('hologram'), media('video'), deleted]),
    );
    expect(parsed.media.map((change) => change.media?.kind)).toEqual([
      'video',
      undefined,
    ]);
    // A row broken in any other way is still refused, never skipped silently.
    const broken = { ...media('video'), syncVersion: -1 };
    expect(syncChangesSchema.safeParse(page([broken])).success).toBe(false);
  });

  it('takes a name longer than this build’s own limit', () => {
    const name = 'n'.repeat(5_000);
    expect(
      syncChangesSchema.parse(page([media('video', name)])).media[0]?.media
        ?.name,
    ).toBe(name);
  });
});
