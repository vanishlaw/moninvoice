import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { config } from '../../config';

vi.mock('../../src/lib/auth', () => ({ getToken: async () => 'token' }));
const { uploadFile } = await import('../../src/lib/graph');

const MB = 1024 * 1024;
const SESSION = 'https://example-my.sharepoint.com/session';
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout'] }));
afterEach(() => {
  vi.useRealTimers();
  config.uploadSessionHost = '';
});

it('sends large files in chunks, resumes after a dropped one, and keeps the token to Graph', async () => {
  config.uploadSessionHost = 'example-my.sharepoint.com';
  const ranges: string[] = [];
  let received = 0;
  let dropped = false;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const headers = init.headers as Record<string, string> | undefined;
    if (url.startsWith(SESSION)) {
      expect(headers?.Authorization).toBeUndefined();
      if (init.method !== 'PUT') return json(200, { nextExpectedRanges: [`${received}-`] });
      if (received > 0 && !dropped) {
        dropped = true;
        throw new TypeError('Failed to fetch');
      }
      ranges.push(headers!['Content-Range']);
      received += (init.body as Blob).size;
      return received === 12 * MB
        ? json(201, { name: 'big 1.pdf' })
        : json(202, { nextExpectedRanges: [`${received}-`] });
    }
    if (url.endsWith('/createUploadSession')) {
      expect(JSON.parse(init.body as string).item['@microsoft.graph.conflictBehavior']).toBe('rename');
      return json(200, { uploadUrl: SESSION });
    }
    return json(200, {});
  });

  const upload = uploadFile('big.pdf', new Blob([new Uint8Array(12 * MB)]), 'application/pdf');
  await vi.waitFor(() => expect(dropped).toBe(true));
  await vi.advanceTimersByTimeAsync(5000);
  expect(await upload).toBe('big 1.pdf');
  expect(ranges).toEqual([
    `bytes 0-${5 * MB - 1}/${12 * MB}`,
    `bytes ${5 * MB}-${10 * MB - 1}/${12 * MB}`,
    `bytes ${10 * MB}-${12 * MB - 1}/${12 * MB}`,
  ]);
});
