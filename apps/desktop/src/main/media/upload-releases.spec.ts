import { describe, expect, it, vi } from 'vitest';

import { ApiError, ServerUnreachableError } from '../api/api-client';
import { UploadReleases } from './upload-releases';

describe('UploadReleases', () => {
  const offline = new ServerUnreachableError(new Error('down'));

  it.each([
    ['never answered', offline],
    ['was restarting for', new ApiError(502, null, 'Bad gateway')],
    ['had too many requests to consider', new ApiError(429, null, 'later')],
  ])(
    'sends one the server %s again, until it is considered',
    async (_case, failure) => {
      const send = vi.fn<(fileId: string) => Promise<void>>();
      send.mockRejectedValueOnce(failure).mockRejectedValueOnce(failure);
      const releases = new UploadReleases(send);

      await releases.release('file-1');
      await releases.retry();
      await releases.retry();
      await releases.retry();

      expect(send.mock.calls).toEqual([['file-1'], ['file-1'], ['file-1']]);
    },
  );

  it('does not repeat one the server refused', async () => {
    const send = vi.fn(async () => {
      throw new ApiError(404, 'RESOURCE_NOT_FOUND', 'gone');
    });
    const releases = new UploadReleases(send);

    await releases.release('file-1');
    await releases.retry();

    expect(send).toHaveBeenCalledTimes(1);
  });
});
