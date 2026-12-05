import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { putFile } from './put-file';

describe('putFile', () => {
  let directory: string;
  let file: string;
  let server: Server | null = null;
  const SIZE = 4 * 1024 * 1024;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'pakita-put-'));
    file = join(directory, 'video.mp4');
    writeFileSync(file, Buffer.alloc(SIZE, 1));
  });
  afterEach(async () => {
    await new Promise<void>((resolve) =>
      server ? server.close(() => resolve()) : resolve(),
    );
    server = null;
    rmSync(directory, { recursive: true, force: true });
  });

  async function listen(
    handler: Parameters<typeof createServer>[1],
    onCheckContinue?: Parameters<typeof createServer>[1],
  ): Promise<string> {
    server = createServer(handler);
    if (onCheckContinue) server.on('checkContinue', onCheckContinue);
    await new Promise<void>((resolve) => server!.listen(0, resolve));
    return `http://127.0.0.1:${(server!.address() as AddressInfo).port}/upload`;
  }

  it('sends the whole file after storage says go ahead', async () => {
    let received = 0;
    const url = await listen((request, response) => {
      request.on('data', (chunk: Buffer) => (received += chunk.length));
      request.on('end', () => response.writeHead(200).end());
    });
    await putFile(url, {}, file, SIZE, () => undefined);
    expect(received).toBe(SIZE);
  });

  it('says storage refused it, without sending the body, when storage refuses up front', async () => {
    let isBodyReceived = false;
    const url = await listen(
      (request) => request.on('data', () => (isBodyReceived = true)),
      (_request, response) => response.writeHead(403).end(),
    );
    await expect(putFile(url, {}, file, SIZE, () => undefined)).rejects.toThrow(
      'storage refused the video (HTTP 403)',
    );
    expect(isBodyReceived).toBe(false);
  });

  it('still sends the file to a server that never says go ahead', async () => {
    let received = 0;
    // With a `checkContinue` listener, Node sends no 100 by itself.
    const url = await listen(
      () => undefined,
      (request, response) => {
        request.on('data', (chunk: Buffer) => (received += chunk.length));
        request.on('end', () => response.writeHead(200).end());
      },
    );
    await putFile(url, {}, file, SIZE, () => undefined);
    expect(received).toBe(SIZE);
  });

  it('says the connection failed when it drops mid-upload', async () => {
    const url = await listen((request) => {
      request.once('data', () => request.socket.destroy());
    });
    await expect(putFile(url, {}, file, SIZE, () => undefined)).rejects.toThrow(
      'Check the connection',
    );
  });
});
