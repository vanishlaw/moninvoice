import { AccessDenied, SignInNeeded, verifyUser } from './auth';
import { listQueue, markUploaded, updateQueueItem, type QueueItem } from './db';
import { fetchUpn, GraphError, uploadFile } from './graph';

const RETRY_DELAYS = [15_000, 60_000, 5 * 60_000];

export interface QueueEvents {
  onChange(): void;
  onUploaded(): void;
  onSignInNeeded(): void;
  onAccessDenied(): void;
}

let events: QueueEvents;
let running = false;
let runAgain = false;
let failures = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

/** The item being sent right now, for the list. */
export let uploadingId: number | undefined;

export function initQueue(handlers: QueueEvents): void {
  events = handlers;
}

/** Uploads everything that is still pending. Safe to call at any time. */
export async function processQueue(): Promise<void> {
  if (running) {
    runAgain = true;
    return;
  }
  running = true;
  clearTimeout(timer);
  try {
    do {
      runAgain = false;
      // One window uploads at a time, or two windows would both send a file.
      await navigator.locks.request('moninvoice-upload', { ifAvailable: true }, async (lock) => {
        if (lock) await uploadPending();
        else scheduleRetry();
      });
    } while (runAgain);
  } catch (error) {
    console.error('Queue stopped', error);
    scheduleRetry();
  } finally {
    running = false;
    events.onChange();
  }
}

async function uploadPending(): Promise<void> {
  const tried = new Set<number>();
  while (navigator.onLine) {
    const item = (await listQueue()).find((q) => (q.status === 'waiting' || q.status === 'failed') && !tried.has(q.id!));
    if (!item) return;
    tried.add(item.id!);
    if (!(await uploadOne(item))) return;
  }
}

/** Returns false if the rest of the queue can't be uploaded now either. */
async function uploadOne(item: QueueItem): Promise<boolean> {
  uploadingId = item.id;
  events.onChange();
  try {
    await verifyUser(fetchUpn);
    const finalName = await uploadFile(item.fileName, item.blob!, item.type);
    await markUploaded(item, finalName);
    failures = 0;
    events.onUploaded();
    return true;
  } catch (error) {
    if (error instanceof SignInNeeded) {
      events.onSignInNeeded();
      return false;
    }
    if (error instanceof AccessDenied) {
      events.onAccessDenied();
      return false;
    }
    console.warn('Upload failed', item.fileName, error);
    if (error instanceof GraphError && !error.isTemporary) {
      await updateQueueItem({ ...item, status: 'failed', error: explain(error) });
      return true;
    }
    await updateQueueItem({ ...item, status: 'waiting', error: "Couldn't reach OneDrive. Will retry." });
    scheduleRetry(error instanceof GraphError ? error.retryAfter : undefined);
    return false;
  } finally {
    uploadingId = undefined;
    events.onChange();
  }
}

function scheduleRetry(afterSeconds = 0): void {
  const delay = RETRY_DELAYS[Math.min(failures++, RETRY_DELAYS.length - 1)];
  clearTimeout(timer);
  timer = setTimeout(processQueue, Math.max(delay, afterSeconds * 1000));
}

function explain(error: GraphError): string {
  if (error.status === 507) return 'OneDrive is full.';
  if (error.status === 413) return 'The file is too large for OneDrive.';
  if (error.status === 401 || error.status === 403) return 'OneDrive refused access.';
  if (error.status === 423) return 'The folder is locked in OneDrive.';
  return `OneDrive refused the file (${error.code || error.status}).`;
}
