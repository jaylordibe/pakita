import { createReadStream } from 'node:fs';
import { type ClientRequest, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

// How long the upload may go without the server reading anything.
const IDLE_TIMEOUT_MILLISECONDS = 60_000;
// How long to wait for storage's go-ahead before sending the body anyway, for
// a server that ignores `Expect` (curl waits 1 s too).
const CONTINUE_WAIT_MILLISECONDS = 1_000;

/**
 * Sends a file to a signed upload URL: one `PUT` of exactly its bytes, with
 * the signed headers and its `Content-Length` (storage checks both), streamed
 * from disk with backpressure, so a 1 GB video never sits in memory.
 *
 * Node's HTTP client, not Electron's `net` like the app's other requests:
 * `net` refuses a `Content-Length` set by hand (`ERR_INVALID_ARGUMENT`,
 * measured) and otherwise either sends the body chunked, which storage
 * refuses for a signed length, or buffers it whole. The cost: this one request
 * does not follow the system's proxy settings.
 *
 * The request asks `Expect: 100-continue` (RFC 9110 §10.1.1) and sends the
 * body only after storage's go-ahead: a refusal (say a bad signature) then
 * arrives before any body, instead of racing a connection reset that some
 * systems (Linux) answer by discarding the refusal.
 */
export async function putFile(
  url: string,
  headers: Record<string, string>,
  path: string,
  sizeBytes: number,
  onProgress: (sentBytes: number) => void,
): Promise<void> {
  const target = new URL(url);
  if (target.protocol !== 'https:' && target.protocol !== 'http:') {
    throw new Error('The upload address is not a web address.');
  }
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
  const request = send(target, {
    method: 'PUT',
    headers: {
      ...headers,
      'content-length': String(sizeBytes),
      expect: '100-continue',
    },
  });
  request.setTimeout(IDLE_TIMEOUT_MILLISECONDS, () =>
    request.destroy(new Error('The upload stalled.')),
  );
  // Storage's answer, once it has one, is what the operator must see, not a
  // broken pipe or early close the stream reports around it.
  let answeredStatus: number | null = null;
  const response = new Promise<number>((resolve, reject) => {
    request.on('response', (incoming) => {
      answeredStatus = incoming.statusCode ?? 0;
      // Drain the body; only the status matters.
      incoming.resume();
      incoming.on('end', () => resolve(incoming.statusCode ?? 0));
      incoming.on('error', reject);
    });
    request.on('error', reject);
  });
  // Awaited only once the body is sent; a failure before then is reported
  // by the pipeline, so this one must not go unhandled.
  response.catch(() => undefined);

  let sentBytes = 0;
  const counted = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      sentBytes += chunk.length;
      onProgress(sentBytes);
      callback(null, chunk);
    },
  });
  try {
    request.flushHeaders();
    if (!(await isAnsweredBeforeBody(request))) {
      await pipeline(createReadStream(path), counted, request);
    }
    const status = await response;
    if (!isSuccess(status)) throw new StorageRefusedError(status);
  } catch (error) {
    request.destroy();
    if (error instanceof StorageRefusedError) throw error;
    // Storage's answer is the result, even when the stream reported a close
    // first: it answers a signed upload only once it has the whole body, and
    // that answer can arrive before this side has seen its last write finish.
    const status = answeredStatus as number | null;
    if (status !== null) {
      if (isSuccess(status)) return;
      throw new StorageRefusedError(status);
    }
    throw new Error('The video could not be uploaded. Check the connection.', {
      cause: error,
    });
  }
}

/** Waits for storage's go-ahead; true when it answered (refused) instead. */
function isAnsweredBeforeBody(request: ClientRequest): Promise<boolean> {
  return new Promise<boolean>((resolve, reject) => {
    const settle = (isAnswered: boolean, error?: Error) => {
      clearTimeout(timer);
      request.off('continue', onContinue);
      request.off('response', onResponse);
      request.off('error', onError);
      if (error) reject(error);
      else resolve(isAnswered);
    };
    const onContinue = () => settle(false);
    const onResponse = () => settle(true);
    const onError = (error: Error) => settle(false, error);
    const timer = setTimeout(onContinue, CONTINUE_WAIT_MILLISECONDS);
    request.once('continue', onContinue);
    request.once('response', onResponse);
    request.once('error', onError);
  });
}

const isSuccess = (status: number) => status >= 200 && status < 300;

class StorageRefusedError extends Error {
  constructor(status: number) {
    super(`The church server’s storage refused the video (HTTP ${status}).`);
    this.name = 'StorageRefusedError';
  }
}
