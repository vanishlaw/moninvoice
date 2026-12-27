/**
 * IndexedDB storage, shared by the page and the service worker.
 *
 * A file moves through: inbox (arrived, not confirmed yet) or pages (camera
 * shots of an unsaved invoice) → queue (waiting for upload) → queue, status
 * "done" (file content removed, only the name is kept for the list).
 * Each move is a single transaction, so a crash can't lose or double a file.
 */
export type Source = 'camera' | 'share' | 'upload';

export interface InboxItem {
  id?: number;
  source: Source;
  /** Shared text or link, stored as a .txt file. */
  isLink?: boolean;
  name: string;
  type: string;
  blob: Blob;
  addedAt: number;
}

export interface CameraPage {
  id?: number;
  jpeg: Blob;
  width: number;
  height: number;
}

/** "held": taken in a photo series that is still open, so it can be deleted. */
export type QueueStatus = 'held' | 'waiting' | 'failed' | 'done';

export interface QueueItem {
  id?: number;
  fileName: string;
  type: string;
  hash: string;
  createdAt: number;
  status: QueueStatus;
  error?: string;
  /** Present until the upload has succeeded. */
  blob?: Blob;
}

export interface UploadedHash {
  hash: string;
  uploadedAt: number;
}

const HASHES_KEPT = 500;
const DONE_KEPT = 50;

type StoreName = 'inbox' | 'pages' | 'queue' | 'hashes';

let connection: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
  connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('moninvoice', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const name of ['inbox', 'pages', 'queue']) {
        db.createObjectStore(name, { keyPath: 'id', autoIncrement: true });
      }
      db.createObjectStore('hashes', { keyPath: 'hash' });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      db.onclose = () => (connection = undefined);
      resolve(db);
    };
    request.onerror = () => {
      connection = undefined;
      reject(request.error);
    };
  });
  return connection;
}

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Runs `work` in one transaction and resolves once it is committed to disk. */
async function transact<T>(
  stores: StoreName[],
  mode: IDBTransactionMode,
  work: (store: (name: StoreName) => IDBObjectStore) => Promise<T> | T,
): Promise<T> {
  const db = await open();
  const tx = db.transaction(stores, mode, { durability: 'strict' });
  const committed = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('Storage transaction aborted'));
  });
  committed.catch(() => {}); // reported through the await below
  let value: T;
  try {
    value = await work((name) => tx.objectStore(name));
  } catch (error) {
    try {
      tx.abort();
    } catch {
      // already finished
    }
    throw error;
  }
  await committed;
  return value;
}

export const listInbox = () =>
  transact(['inbox'], 'readonly', (s) => result<InboxItem[]>(s('inbox').getAll()));

export const addToInbox = (items: InboxItem[]) =>
  transact(['inbox'], 'readwrite', (s) => {
    for (const item of items) s('inbox').add(item);
  });

export const removeFromInbox = (id: number) =>
  transact(['inbox'], 'readwrite', (s) => {
    s('inbox').delete(id);
  });

export const listPages = () =>
  transact(['pages'], 'readonly', (s) => result<CameraPage[]>(s('pages').getAll()));

export const addPage = (page: CameraPage) =>
  transact(['pages'], 'readwrite', (s) => {
    s('pages').add(page);
  });

export const removePage = (id: number) =>
  transact(['pages'], 'readwrite', (s) => {
    s('pages').delete(id);
  });

export const clearPages = () =>
  transact(['pages'], 'readwrite', (s) => {
    s('pages').clear();
  });

/** Moves an inbox item to the queue. Does nothing if another window already did. */
export const queueFromInbox = (inboxId: number, item: QueueItem) =>
  transact(['inbox', 'queue'], 'readwrite', async (s) => {
    if ((await result(s('inbox').getKey(inboxId))) === undefined) return;
    s('inbox').delete(inboxId);
    s('queue').add(item);
  });

/** Queues the finished PDF and removes the pages it was made from. */
export const queueFromPages = (item: QueueItem) =>
  transact(['pages', 'queue'], 'readwrite', (s) => {
    s('pages').clear();
    s('queue').add(item);
  });

export const addHeld = (item: QueueItem) =>
  transact(['queue'], 'readwrite', async (s) => (await result(s('queue').add(item))) as number);

export const renameHeld = (id: number, fileName: string) =>
  transact(['queue'], 'readwrite', async (s) => {
    const item = await result<QueueItem | undefined>(s('queue').get(id));
    if (item?.status === 'held') s('queue').put({ ...item, fileName } satisfies QueueItem);
  });

export const removeHeld = (id: number) =>
  transact(['queue'], 'readwrite', async (s) => {
    const item = await result<QueueItem | undefined>(s('queue').get(id));
    if (item?.status === 'held') s('queue').delete(id);
  });

/** Lets the photos of a series go out, also after a crash in the middle of it. */
export const releaseHeld = () =>
  transact(['queue'], 'readwrite', async (s) => {
    for (const item of await result<QueueItem[]>(s('queue').getAll())) {
      if (item.status === 'held') s('queue').put({ ...item, status: 'waiting' } satisfies QueueItem);
    }
  });

export const listQueue = () =>
  transact(['queue'], 'readonly', (s) => result<QueueItem[]>(s('queue').getAll()));

export const updateQueueItem = (item: QueueItem) =>
  transact(['queue'], 'readwrite', (s) => {
    s('queue').put(item);
  });

/** Records a finished upload: drops the content, keeps the name and the hash. */
export const markUploaded = (item: QueueItem, finalName: string) =>
  transact(['queue', 'hashes'], 'readwrite', async (s) => {
    const { blob: _blob, error: _error, ...rest } = item;
    s('queue').put({ ...rest, fileName: finalName, status: 'done' } satisfies QueueItem);
    s('hashes').put({ hash: item.hash, uploadedAt: Date.now() } satisfies UploadedHash);

    const done = (await result<QueueItem[]>(s('queue').getAll())).filter((q) => q.status === 'done');
    for (const old of done.slice(0, -DONE_KEPT)) s('queue').delete(old.id!);

    const hashes = await result<UploadedHash[]>(s('hashes').getAll());
    hashes.sort((a, b) => b.uploadedAt - a.uploadedAt);
    for (const old of hashes.slice(HASHES_KEPT)) s('hashes').delete(old.hash);
  });

/** True if the same content was uploaded before or is already in the queue. */
export const isKnownHash = (hash: string) =>
  transact(['queue', 'hashes'], 'readonly', async (s) => {
    if ((await result(s('hashes').getKey(hash))) !== undefined) return true;
    const queue = await result<QueueItem[]>(s('queue').getAll());
    return queue.some((q) => q.hash === hash);
  });
