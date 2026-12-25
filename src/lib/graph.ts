import { config } from '../../config';
import { getToken } from './auth';

const GRAPH = 'https://graph.microsoft.com/v1.0';
const SIMPLE_UPLOAD_LIMIT = 4 * 1024 * 1024;
/** Must be a multiple of 320 KiB. */
const CHUNK_SIZE = 16 * 320 * 1024;
const CHUNK_RETRIES = 3;
const SHORT_TIMEOUT = 30_000;
const UPLOAD_TIMEOUT = 10 * 60_000;

/** A refusal from Microsoft. Network failures surface as fetch's own errors. */
export class GraphError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Seconds, from the Retry-After header. */
    readonly retryAfter?: number,
  ) {
    super(message);
  }

  /** Worth trying again without the user doing anything. */
  get isTemporary(): boolean {
    return this.status === 408 || this.status === 429 || (this.status >= 500 && this.status !== 507);
  }
}

async function toError(response: Response): Promise<GraphError> {
  const body = await response.json().catch(() => null);
  return new GraphError(
    response.status,
    body?.error?.code ?? '',
    body?.error?.message ?? response.statusText,
    Number(response.headers.get('Retry-After')) || undefined,
  );
}

async function call(path: string, init: RequestInit = {}, timeout = SHORT_TIMEOUT): Promise<any> {
  const send = async (forceRefresh: boolean) =>
    fetch(GRAPH + path, {
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${await getToken({ forceRefresh })}` },
      signal: AbortSignal.timeout(timeout),
    });
  let response = await send(false);
  if (response.status === 401) response = await send(true);
  if (!response.ok) throw await toError(response);
  return response.json();
}

const itemPath = (path: string) =>
  `/me/drive/root:/${path.split('/').map(encodeURIComponent).join('/')}`;

export async function fetchUpn(): Promise<string> {
  return (await call('/me?$select=userPrincipalName')).userPrincipalName;
}

let folderReady = false;

async function exists(path: string): Promise<boolean> {
  try {
    await call(`${itemPath(path)}?$select=id`);
    return true;
  } catch (error) {
    if (error instanceof GraphError && error.status === 404) return false;
    throw error;
  }
}

async function ensureFolder(): Promise<void> {
  if (folderReady) return;
  if (!(await exists(config.folder))) {
    let parent = '';
    for (const name of config.folder.split('/')) {
      const path = parent ? `${parent}/${name}` : name;
      if (!(await exists(path))) await createFolder(parent, name);
      parent = path;
    }
  }
  folderReady = true;
}

async function createFolder(parent: string, name: string): Promise<void> {
  const children = parent ? `${itemPath(parent)}:/children` : '/me/drive/root/children';
  try {
    await call(children, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }),
    });
  } catch (error) {
    // Created by someone else in the meantime.
    if (!(error instanceof GraphError && error.status === 409)) throw error;
  }
}

/** Uploads into the target folder. Returns the name OneDrive gave the file. */
export async function uploadFile(name: string, blob: Blob, type: string): Promise<string> {
  await ensureFolder();
  try {
    return await send(name, blob, type);
  } catch (error) {
    if (!(error instanceof GraphError && error.status === 404)) throw error;
    // The folder was moved or deleted while the app was open.
    folderReady = false;
    await ensureFolder();
    return send(name, blob, type);
  }
}

async function send(name: string, blob: Blob, type: string): Promise<string> {
  if (blob.size > SIMPLE_UPLOAD_LIMIT && config.uploadSessionHost) {
    return uploadInChunks(name, blob);
  }
  const url = `${itemPath(`${config.folder}/${name}`)}:/content?@microsoft.graph.conflictBehavior=rename`;
  const item = await call(
    url,
    { method: 'PUT', headers: { 'Content-Type': type }, body: blob },
    UPLOAD_TIMEOUT,
  );
  return item.name;
}

async function uploadInChunks(name: string, blob: Blob): Promise<string> {
  const { uploadUrl } = await call(`${itemPath(`${config.folder}/${name}`)}:/createUploadSession`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'rename' } }),
  });

  let start = 0;
  let retries = 0;
  while (true) {
    const end = Math.min(start + CHUNK_SIZE, blob.size);
    try {
      // The URL carries its own authorization. Sending the token here fails.
      const response = await fetch(uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Range': `bytes ${start}-${end - 1}/${blob.size}` },
        body: blob.slice(start, end),
        signal: AbortSignal.timeout(UPLOAD_TIMEOUT),
      });
      if (!response.ok) throw await toError(response);
      const body = await response.json();
      if (response.status !== 202) return body.name;
      start = nextStart(body);
      retries = 0;
    } catch (error) {
      const permanent = error instanceof GraphError && !error.isTemporary;
      if (permanent || ++retries > CHUNK_RETRIES) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** retries));
      const status = await fetch(uploadUrl, { signal: AbortSignal.timeout(SHORT_TIMEOUT) });
      if (!status.ok) throw await toError(status);
      start = nextStart(await status.json());
    }
  }
}

const nextStart = (status: { nextExpectedRanges: string[] }) =>
  Number(status.nextExpectedRanges[0].split('-')[0]);
