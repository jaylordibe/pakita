import type { z } from 'zod';

import type { components } from '../../shared/api/openapi';
import { errorEnvelopeSchema, validationDetailsSchema } from './api-schemas';

const REQUEST_TIMEOUT_MILLISECONDS = 15_000;
/** Above any ordinary answer (a page of 100 long songs); larger is refused. */
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
/** Far above any error envelope; a proxy's error page is cut here. */
const MAX_ERROR_BYTES = 256 * 1024;

export type FetchFunction = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

const ANSWERED_ELSEWHERE =
  'The church server answered from another address. Ask its administrator for the address to use, and connect to that one.';
/** How Electron's net.fetch rejects a redirect it was told not to follow. */
const REDIRECT_CANCELLED = 'Redirect was cancelled';

/** The codes this build knows. */
export type ErrorCode = components['schemas']['ErrorCode'];

/** A request that reached the server and was refused. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    /** A newer server's code may be none of these, and then matches nothing. */
    readonly errorCode: ErrorCode | null,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * The server answered with something this build does not understand: often a
 * sign that the two need different versions of each other.
 */
export class UnexpectedResponseError extends ApiError {
  constructor(status: number, message: string) {
    super(status, null, message);
    this.name = 'UnexpectedResponseError';
  }
}

/** Whether a failure may mean that the app and server versions do not match. */
export const isContractFailure = (error: unknown): boolean =>
  error instanceof UnexpectedResponseError ||
  (error instanceof ApiError && error.errorCode === 'VALIDATION_FAILED');

/** The server could not be reached (offline, DNS, timeout, TLS). */
export class ServerUnreachableError extends Error {
  constructor(cause: unknown) {
    super('The church server could not be reached.', { cause });
    this.name = 'ServerUnreachableError';
  }
}

/**
 * Whether the server may have done what was asked although its answer never
 * came: nothing arrived, a proxy answered for it (502 while the server
 * restarts), or what arrived could not be read.
 */
export const isOutcomeUnknown = (error: unknown): boolean =>
  error instanceof ServerUnreachableError ||
  error instanceof UnexpectedResponseError ||
  (error instanceof ApiError && error.status >= 500);

/**
 * Whether the server considered the request and said no. Not when it never got
 * that far: signed out (401), too many requests (429).
 */
export const isRefusal = (error: unknown): boolean =>
  error instanceof ApiError &&
  !isOutcomeUnknown(error) &&
  error.status !== 401 &&
  error.status !== 429;

export interface ApiRequest<Result> {
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** A path under the server's origin, e.g. `/api/public/server-info`. */
  readonly path: string;
  /** Validates the response body; omitted for a body-less response. */
  readonly schema?: z.ZodType<Result>;
  readonly body?: unknown;
  /** A multipart body (a file upload), instead of `body`'s JSON. */
  readonly formData?: FormData;
  readonly accessToken?: string;
  readonly headers?: Readonly<Record<string, string>>;
  /** Overrides the default timeout, for a large download. */
  readonly timeoutMilliseconds?: number;
  /** Overrides the default response size limit, for a large download. */
  readonly maxResponseBytes?: number;
}

/**
 * Talks to one Pakita server. Every response body is validated against its
 * schema before anything uses it: the server is trusted for content, never
 * for shape.
 */
export class ApiClient {
  constructor(
    readonly origin: string,
    private readonly fetchFunction: FetchFunction,
  ) {}

  async request<Result>(request: ApiRequest<Result>): Promise<Result> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...request.headers,
    };
    if (request.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (request.accessToken) {
      headers.Authorization = `Bearer ${request.accessToken}`;
    }

    let response: Response;
    try {
      response = await this.fetchFunction(`${this.origin}${request.path}`, {
        method: request.method,
        headers,
        // A multipart body sets its own Content-Type, with its boundary.
        body:
          request.formData ??
          (request.body === undefined
            ? undefined
            : JSON.stringify(request.body)),
        signal: AbortSignal.timeout(
          request.timeoutMilliseconds ?? REQUEST_TIMEOUT_MILLISECONDS,
        ),
        // Never follow a redirect off the server the operator chose; one is
        // reported as such below, not as an unreachable server.
        redirect: 'manual',
      });
    } catch (error) {
      // Electron's net.fetch does not return a manual redirect: it rejects
      // the request, saying so.
      if (error instanceof Error && error.message === REDIRECT_CANCELLED) {
        throw new ApiError(0, null, ANSWERED_ELSEWHERE);
      }
      throw new ServerUnreachableError(error);
    }
    if (
      response.type === 'opaqueredirect' ||
      (response.status >= 300 && response.status < 400)
    ) {
      await response.body?.cancel();
      throw new ApiError(response.status, null, ANSWERED_ELSEWHERE);
    }

    if (!response.ok) {
      throw await toApiError(response);
    }
    if (!request.schema) {
      return undefined as Result;
    }
    const maxBytes = request.maxResponseBytes ?? MAX_RESPONSE_BYTES;
    const text = await readText(response, maxBytes);
    if (text === null) {
      throw new ApiError(
        response.status,
        null,
        'The server sent a response too large for Pakita to read.',
      );
    }
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new UnexpectedResponseError(
        response.status,
        'The server sent a response Pakita could not read.',
      );
    }
    const parsed = request.schema.safeParse(body);
    if (!parsed.success) {
      throw new UnexpectedResponseError(
        response.status,
        'The server sent a response Pakita did not expect. Is it a compatible Pakita server?',
      );
    }
    return parsed.data;
  }
}

/**
 * A body as text, or null once it exceeds `maxBytes`: read as it arrives, so
 * an endless one is never held in memory. A connection lost partway is an
 * unreachable server, not an unreadable answer.
 */
async function readText(
  response: Response,
  maxBytes: number,
): Promise<string | null> {
  if (!response.body) return '';
  const chunks: Uint8Array[] = [];
  let receivedBytes = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      receivedBytes += value.byteLength;
      if (receivedBytes > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch (error) {
    throw new ServerUnreachableError(error);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function toApiError(response: Response): Promise<ApiError> {
  const text = await readText(response, MAX_ERROR_BYTES);
  let body: unknown = null;
  try {
    body = JSON.parse(text ?? '');
  } catch {
    // Not JSON: a proxy's error page, for instance.
  }
  const envelope = errorEnvelopeSchema.safeParse(body);
  if (!envelope.success) {
    return new ApiError(
      response.status,
      null,
      `The server answered ${response.status}.`,
    );
  }
  const message = Array.isArray(envelope.data.message)
    ? envelope.data.message.join(' ')
    : (envelope.data.message ?? `The server answered ${response.status}.`);
  // "Validation failed" alone does not say what to change; the details do.
  const details =
    envelope.data.errorCode === 'VALIDATION_FAILED'
      ? validationDetailsSchema.safeParse(envelope.data.details)
      : null;
  const reasons = details?.success
    ? details.data.flatMap((detail) => detail.constraints)
    : [];
  return new ApiError(
    response.status,
    envelope.data.errorCode as ErrorCode,
    reasons.length > 0 ? `${message}: ${reasons.join('; ')}.` : message,
  );
}
