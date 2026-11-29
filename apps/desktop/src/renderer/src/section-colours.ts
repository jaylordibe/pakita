import type { SongSectionKind } from '../../shared/slides';

// Which section colour (style.css: --section-*) a slide's band takes: one
// hue per kind of section, the same in the Show grid and the song editor.
// Intros and endings share one; anything else, and Bible passages, the
// neutral one.
const BANDS: Record<SongSectionKind, string> = {
  verse: 'verse',
  chorus: 'chorus',
  bridge: 'bridge',
  intro: 'intro',
  outro: 'intro',
  custom: 'other',
};

/** The band class for a section kind: `band-verse`, `band-chorus`… */
export function bandClass(kind: SongSectionKind | undefined): string {
  return `band-${kind ? BANDS[kind] : 'other'}`;
}
