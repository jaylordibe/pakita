import { isRetriedCreate } from './retried-create.util';

describe('isRetriedCreate', () => {
  const held = { workspaceId: 'church', createdBy: 'me', deletedAt: null };

  it('is a first create when nothing holds the id', () => {
    expect(isRetriedCreate(null, 'church', 'me')).toBe(false);
  });

  it('is a repeat when the same person created it in the same workspace', () => {
    expect(isRetriedCreate(held, 'church', 'me')).toBe(true);
  });

  it.each([
    ['another workspace', { ...held, workspaceId: 'other' }],
    ['another person', { ...held, createdBy: 'someone' }],
    ['a deleted row', { ...held, deletedAt: new Date() }],
  ])('refuses an id held by %s', (_what, row) => {
    expect(() => isRetriedCreate(row, 'church', 'me')).toThrow(
      'This id is already in use',
    );
  });
});
