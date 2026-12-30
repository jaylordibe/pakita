import { effectScope, type EffectScope, ref } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  hasUnsavedChanges,
  keepEditing,
  leave,
  pendingLeave,
  useUnsavedChanges,
} from './unsaved-changes';

describe('leaving unsaved changes', () => {
  let scope: EffectScope;
  const isChanged = ref(false);

  function openEditor(): void {
    scope = effectScope();
    scope.run(() =>
      useUnsavedChanges(() => isChanged.value, 'Leaving loses the song.'),
    );
  }

  afterEach(() => {
    scope.stop();
    isChanged.value = false;
  });

  it('goes at once when nothing would be lost', () => {
    openEditor();
    const go = vi.fn();
    leave(go);
    expect(go).toHaveBeenCalledOnce();
    expect(pendingLeave.value).toBeNull();
  });

  it('asks first, and goes only once the operator says so', () => {
    openEditor();
    isChanged.value = true;
    const go = vi.fn();
    leave(go);
    expect(hasUnsavedChanges.value).toBe(true);
    expect(go).not.toHaveBeenCalled();
    expect(pendingLeave.value?.message).toBe('Leaving loses the song.');
    pendingLeave.value?.leave();
    expect(go).toHaveBeenCalledOnce();
    expect(pendingLeave.value).toBeNull();
  });

  it('stays when the operator keeps editing', () => {
    openEditor();
    isChanged.value = true;
    const go = vi.fn();
    leave(go);
    keepEditing();
    expect(pendingLeave.value).toBeNull();
    expect(go).not.toHaveBeenCalled();
  });

  it('withdraws the question once the changes are saved', () => {
    openEditor();
    isChanged.value = true;
    leave(vi.fn());
    isChanged.value = false;
    expect(pendingLeave.value).toBeNull();
  });

  it('forgets an editor that has closed', () => {
    openEditor();
    isChanged.value = true;
    leave(vi.fn());
    scope.stop();
    expect(hasUnsavedChanges.value).toBe(false);
    expect(pendingLeave.value).toBeNull();
  });
});
