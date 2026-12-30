import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from './api-client';
import { retryWhenRateLimited } from './rate-limit';

describe('retryWhenRateLimited', () => {
  const tooMany = new ApiError(429, 'RATE_LIMITED', 'slow down');

  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('waits, then sends it again', async () => {
    const send = vi.fn(async () => 'page').mockRejectedValueOnce(tooMany);
    const result = retryWhenRateLimited(send);
    await vi.advanceTimersByTimeAsync(14_000);
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(result).resolves.toBe('page');
  });

  it('gives up in the end, and at once on any other failure', async () => {
    const send = vi.fn(async () => Promise.reject(tooMany));
    const result = expect(retryWhenRateLimited(send)).rejects.toBe(tooMany);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    await result;
    expect(send).toHaveBeenCalledTimes(6);

    const refused = new ApiError(403, null, 'no');
    await expect(
      retryWhenRateLimited(() => Promise.reject(refused)),
    ).rejects.toBe(refused);
  });
});
