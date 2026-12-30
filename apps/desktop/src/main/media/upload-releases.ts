import { isRefusal } from '../api/api-client';

/**
 * Gives back the storage of uploads that were never added. The server counts
 * one against the church until it expires, hours later, and the connection
 * that broke the upload usually breaks the release too: one the server did not
 * consider is sent again before the next upload.
 */
export class UploadReleases {
  private readonly unreleased = new Set<string>();

  constructor(private readonly send: (fileId: string) => Promise<unknown>) {}

  /** Never rejects: the failure to tell is the upload's own. */
  async release(fileId: string): Promise<void> {
    this.unreleased.add(fileId);
    try {
      await this.send(fileId);
    } catch (error) {
      if (!isRefusal(error)) return;
      // Refused: the file was added after all, or is gone.
    }
    this.unreleased.delete(fileId);
  }

  async retry(): Promise<void> {
    for (const fileId of [...this.unreleased]) await this.release(fileId);
  }
}
