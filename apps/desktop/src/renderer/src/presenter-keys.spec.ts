import { describe, expect, it } from 'vitest';

import { presenterActionOf, takesTyping } from './presenter-keys';

const press = (key: string, held: Partial<Record<string, boolean>> = {}) =>
  presenterActionOf({
    key,
    repeat: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    ...held,
  });

describe('presenterActionOf', () => {
  it('steps, blacks out and hides the text', () => {
    expect(press('PageDown')).toBe('next');
    expect(press('ArrowLeft')).toBe('previous');
    expect(press('.')).toBe('toggleBlackout');
    expect(press('T')).toBe('toggleTextHidden');
    expect(press('q')).toBeNull();
  });

  it('leaves a key with a modifier to its own shortcut', () => {
    expect(press('b', { metaKey: true })).toBeNull();
    expect(press('t', { ctrlKey: true })).toBeNull();
    expect(press('ArrowLeft', { altKey: true })).toBeNull();
  });

  it('never flickers the blackout while its key is held', () => {
    expect(press('b', { repeat: true })).toBeNull();
    expect(press('ArrowRight', { repeat: true })).toBe('next');
  });
});

describe('takesTyping', () => {
  it('keeps the keys only for fields that hold text', () => {
    expect(takesTyping({ tagName: 'INPUT', type: 'search' })).toBe(true);
    expect(takesTyping({ tagName: 'TEXTAREA' })).toBe(true);
    expect(takesTyping({ tagName: 'INPUT', type: 'range' })).toBe(false);
    expect(takesTyping({ tagName: 'SELECT' })).toBe(false);
  });
});
