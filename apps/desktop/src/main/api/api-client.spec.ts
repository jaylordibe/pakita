import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { ApiClient, ApiError, ServerUnreachableError } from './api-client';

const pingSchema = z.object({ isOk: z.boolean() });

function clientAnswering(response: Response | Error) {
  const fetchFunction = vi.fn(() =>
    response instanceof Error
      ? Promise.reject(response)
      : Promise.resolve(response),
  );
  return {
    client: new ApiClient('https://pakita.example.org', fetchFunction),
    fetchFunction,
  };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

describe('ApiClient', () => {
  it('sends JSON with the bearer token and returns the validated body', async () => {
    const { client, fetchFunction } = clientAnswering(
      json(200, { isOk: true }),
    );

    await expect(
      client.request({
        method: 'POST',
        path: '/api/thing',
        schema: pingSchema,
        body: { name: 'x' },
        accessToken: 'token',
      }),
    ).resolves.toEqual({ isOk: true });

    const [url, init] = fetchFunction.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe('https://pakita.example.org/api/thing');
    expect(init.redirect).toBe('manual');
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer token',
      'Content-Type': 'application/json',
    });
    expect(init.body).toBe('{"name":"x"}');
  });

  it('says the server redirected, never that it could not be reached', async () => {
    const client = new ApiClient(
      'https://pakita.example.org',
      vi.fn(
        async () =>
          new Response(null, {
            status: 301,
            headers: { Location: 'https://www.pakita.example.org/api/thing' },
          }),
      ),
    );
    const failure = client.request({
      method: 'GET',
      path: '/api/thing',
      schema: pingSchema,
    });
    await expect(failure).rejects.toBeInstanceOf(ApiError);
    await expect(failure).rejects.toThrow('answered from another address');
  });

  it('says the server redirected when Electron refuses to follow it', async () => {
    const client = new ApiClient(
      'https://pakita.example.org',
      vi.fn(async () => {
        throw new Error('Redirect was cancelled');
      }),
    );
    await expect(
      client.request({ method: 'GET', path: '/api/thing', schema: pingSchema }),
    ).rejects.toThrow('answered from another address');
  });

  it('refuses a body larger than the request allows, declared or not', async () => {
    const big = JSON.stringify({ isOk: true, padding: 'x'.repeat(200) });
    const request = {
      method: 'GET' as const,
      path: '/api/thing',
      schema: pingSchema.passthrough(),
      maxResponseBytes: 100,
    };
    const declared = clientAnswering(
      new Response(big, { headers: { 'Content-Length': String(big.length) } }),
    );
    await expect(declared.client.request(request)).rejects.toBeInstanceOf(
      ApiError,
    );
    const undeclared = clientAnswering(new Response(big));
    await expect(undeclared.client.request(request)).rejects.toThrow(
      'too large',
    );
  });

  it('turns the error envelope into an ApiError with its errorCode', async () => {
    const { client } = clientAnswering(
      json(401, {
        errorCode: 'INVALID_CREDENTIALS',
        message: 'Wrong password',
      }),
    );
    const failure = client.request({
      method: 'POST',
      path: '/api/auth/login',
      schema: pingSchema,
    });
    await expect(failure).rejects.toBeInstanceOf(ApiError);
    await expect(failure).rejects.toMatchObject({
      status: 401,
      errorCode: 'INVALID_CREDENTIALS',
      message: 'Wrong password',
    });
  });

  it('says what a refused request broke, from its validation details', async () => {
    const { client } = clientAnswering(
      json(400, {
        errorCode: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: [
          {
            field: 'verses[0].text',
            constraints: [
              'text must be shorter than or equal to 8000 characters',
            ],
          },
        ],
      }),
    );
    await expect(
      client.request({ method: 'PUT', path: '/api/thing', schema: pingSchema }),
    ).rejects.toMatchObject({
      errorCode: 'VALIDATION_FAILED',
      message:
        'Validation failed: text must be shorter than or equal to 8000 characters.',
    });
  });

  it('keeps the message when details are null or another shape', async () => {
    for (const details of [null, { retryAfterSeconds: 3 }]) {
      const { client } = clientAnswering(
        json(409, { errorCode: 'CONFLICT', message: 'Taken', details }),
      );
      await expect(
        client.request({
          method: 'POST',
          path: '/api/thing',
          schema: pingSchema,
        }),
      ).rejects.toMatchObject({ errorCode: 'CONFLICT', message: 'Taken' });
    }
  });

  it('refuses a body of the wrong shape', async () => {
    const { client } = clientAnswering(json(200, { isOk: 'yes' }));
    await expect(
      client.request({ method: 'GET', path: '/api/thing', schema: pingSchema }),
    ).rejects.toMatchObject({ errorCode: null, status: 200 });
  });

  it('copes with an error page that is not JSON', async () => {
    const { client } = clientAnswering(
      new Response('<h1>Bad gateway</h1>', { status: 502 }),
    );
    await expect(
      client.request({ method: 'GET', path: '/api/thing', schema: pingSchema }),
    ).rejects.toMatchObject({ status: 502, errorCode: null });
  });

  it('reports an unreachable server distinctly', async () => {
    const { client } = clientAnswering(new TypeError('fetch failed'));
    await expect(
      client.request({ method: 'GET', path: '/api/thing', schema: pingSchema }),
    ).rejects.toBeInstanceOf(ServerUnreachableError);
  });

  it('stops reading a body that never ends, an error page’s included', async () => {
    for (const status of [200, 502]) {
      let sent = 0;
      const endless = new ReadableStream<Uint8Array>({
        pull(controller) {
          sent += 64 * 1024;
          controller.enqueue(new Uint8Array(64 * 1024));
        },
      });
      const { client } = clientAnswering(new Response(endless, { status }));
      await expect(
        client.request({
          method: 'GET',
          path: '/api/thing',
          schema: pingSchema,
          maxResponseBytes: 256 * 1024,
        }),
      ).rejects.toMatchObject({ status, errorCode: null });
      expect(sent).toBeLessThan(1024 * 1024);
    }
  });

  it('reports a connection lost partway as unreachable, not as unreadable', async () => {
    const { client } = clientAnswering(
      new Response(
        new ReadableStream<Uint8Array>({
          pull: (controller) => controller.error(new TypeError('network')),
        }),
      ),
    );
    await expect(
      client.request({ method: 'GET', path: '/api/thing', schema: pingSchema }),
    ).rejects.toBeInstanceOf(ServerUnreachableError);
  });
});
