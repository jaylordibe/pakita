import { describe, expect, it } from 'vitest';

import { kindName, nameForKind } from './song-sections';

describe('kindName', () => {
  it('capitalises the kind', () => {
    expect(kindName('verse')).toBe('Verse');
    expect(kindName('chorus')).toBe('Chorus');
  });
});

describe('nameForKind', () => {
  it('follows the kind while the name is just the kind', () => {
    expect(nameForKind('Verse', 'verse', 'chorus')).toBe('Chorus');
    expect(nameForKind(' Verse ', 'verse', 'bridge')).toBe('Bridge');
  });

  it('names an unnamed section after its new kind', () => {
    expect(nameForKind('', 'verse', 'chorus')).toBe('Chorus');
  });

  it('keeps a name the person typed', () => {
    expect(nameForKind('Verse 1', 'verse', 'chorus')).toBe('Verse 1');
    expect(nameForKind('Final chorus', 'chorus', 'outro')).toBe('Final chorus');
  });
});
