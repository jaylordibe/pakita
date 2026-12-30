import { describe, expect, it } from 'vitest';

import { applicationMenuTemplate } from './application-menu';

const rolesOf = (isDevelopment: boolean) =>
  JSON.stringify(applicationMenuTemplate({ isMac: true, isDevelopment }));

describe('applicationMenuTemplate', () => {
  it('offers no Reload to an operator', () => {
    expect(rolesOf(false).toLowerCase()).not.toContain('reload');
    expect(rolesOf(true)).toContain('forceReload');
  });

  it('keeps the Edit menu, which copy and paste need on macOS', () => {
    expect(rolesOf(false)).toContain('editMenu');
  });
});
