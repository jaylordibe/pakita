import { describe, expect, it } from 'vitest';

import { kindName, tagOf } from './song-sections';

describe('kindName', () => {
  it('capitalises the kind', () => {
    expect(kindName('verse')).toBe('Verse');
    expect(kindName('chorus')).toBe('Chorus');
  });
});

describe('tagOf', () => {
  it('is the tag the name says, numbered or not', () => {
    expect(tagOf('Verse', 'verse')).toBe('Verse');
    expect(tagOf(' chorus 2 ', 'chorus')).toBe('Chorus');
    expect(tagOf('Ending', 'outro')).toBe('Ending');
  });

  it('tells apart the tags the server stores as custom', () => {
    expect(tagOf('Pre-Chorus', 'custom')).toBe('Pre-Chorus');
    expect(tagOf('Tag 1', 'custom')).toBe('Tag');
  });

  it('is the kind’s for a name the person made up', () => {
    expect(tagOf('Opening verse', 'verse')).toBe('Verse');
    expect(tagOf('Spoken', 'custom')).toBe('Custom');
    expect(tagOf('', 'bridge')).toBe('Bridge');
  });
});
