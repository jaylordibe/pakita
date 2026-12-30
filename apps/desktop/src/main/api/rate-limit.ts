import { ApiError } from './api-client';

const RATE_LIMIT_RETRIES = 5;
const RATE_LIMIT_DELAY_MILLISECONDS = 15_000;

/**
 * Sends one of many requests in a row (a Bible's chapters, a library's
 * pages), waiting and trying again when the server says there were too many.
 */
export async function retryWhenRateLimited<Result>(
  send: () => Promise<Result>,
): Promise<Result> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await send();
    } catch (error) {
      const isRateLimited = error instanceof ApiError && error.status === 429;
      if (!isRateLimited || attempt >= RATE_LIMIT_RETRIES) throw error;
      await new Promise((resolve) =>
        setTimeout(resolve, RATE_LIMIT_DELAY_MILLISECONDS),
      );
    }
  }
}
