import {
  access,
  currentUpn,
  initAuth,
  signIn,
  signInError,
  trySignInAutomatically,
} from './lib/auth';
import { addToInbox, listInbox, listPages, listQueue, releaseHeld } from './lib/db';
import { isAccepted } from './lib/files';
import { initQueue, processQueue, uploadingId } from './lib/queue';
import { editPages, storePhotos } from './ui/camera';
import { tell, toast } from './ui/dialogs';
import { h, plural } from './ui/dom';
import { renderHome } from './ui/home';
import { snapSeries } from './ui/series';
import { reviewInbox } from './ui/review';

const app = document.getElementById('app')!;
let updateHome: ReturnType<typeof renderHome> | undefined;
let signInNeeded = false;
/** True while a sheet is open; the app must not leave the page then. */
let intakeOpen = false;

const cameraInput = h('input', { type: 'file', accept: 'image/*', hidden: true });
cameraInput.setAttribute('capture', 'environment');
const fileInput = h('input', {
  type: 'file',
  accept: 'application/pdf,image/*,.pdf,.jpg,.jpeg,.png,.heic',
  multiple: true,
  hidden: true,
});
document.body.append(cameraInput, fileInput);

function pick(input: HTMLInputElement): Promise<File[]> {
  return new Promise((resolve) => {
    input.value = '';
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.oncancel = () => resolve([]);
    input.click();
  });
}

const takePhotos = () => pick(cameraInput);

async function refresh(): Promise<void> {
  updateHome?.(await listQueue(), { uploadingId, signInNeeded, online: navigator.onLine });
}

/** Handles whatever has arrived: open camera pages first, then files. */
async function processIntake(): Promise<void> {
  if (intakeOpen || access() !== 'ready') return;
  intakeOpen = true;
  try {
    if ((await listPages()).length) await editPages(takePhotos);
    let inbox;
    while ((inbox = await listInbox()).length) await reviewInbox(inbox);
  } finally {
    intakeOpen = false;
  }
  await refresh();
  void processQueue();
}

async function reportStorageProblems(work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (error) {
    console.error(error);
    await tell('The file could not be read or stored on this device, so it was NOT saved. Check that it opens and that there is free space, then try again.');
  }
}

const snap = () =>
  reportStorageProblems(async () => {
    const photos = await takePhotos();
    if (!photos.length) return;
    toast('Adding page…');
    await storePhotos(photos);
    await processIntake();
  });

const snapSeveral = () =>
  reportStorageProblems(async () => {
    if (intakeOpen) return;
    intakeOpen = true;
    try {
      await snapSeries();
    } finally {
      intakeOpen = false;
    }
    await processIntake();
  });

const choose = () => reportStorageProblems(async () => takeFiles(await pick(fileInput)));

async function takeFiles(files: File[]): Promise<void> {
  const refused = files.filter((file) => !isAccepted(file));
  if (refused.length) {
    await tell(
      'Not saved. MonInvoice only takes PDF files and images:',
      refused.map((file) => file.name),
    );
  }
  const accepted = files.filter((file) => isAccepted(file));
  if (!accepted.length) return;
  const addedAt = Date.now();
  await addToInbox(
    await Promise.all(
      accepted.map(async (file) => ({
        source: 'upload' as const,
        name: file.name,
        type: file.type,
        // Copied, so that changing or deleting the original has no effect.
        blob: new Blob([await file.arrayBuffer()], { type: file.type }),
        addedAt,
      })),
    ),
  );
  await processIntake();
}

/** Drops work on the whole window, so a near miss doesn't open the file instead. */
function enableDrop(): void {
  let depth = 0;
  const mark = (over: boolean) => document.body.classList.toggle('dragging', over);
  addEventListener('dragenter', () => mark(++depth > 0));
  addEventListener('dragleave', () => mark(--depth > 0));
  addEventListener('dragover', (event) => event.preventDefault());
  window.addEventListener('drop', (event) => {
    event.preventDefault();
    depth = 0;
    mark(false);
    const files = [...(event.dataTransfer?.files ?? [])];
    if (access() !== 'ready') return;
    if (!files.length) {
      // Some mail programs and web pages hand over a link instead of the file.
      void tell(
        'The program you dragged from did not pass on a file. Save the file to your computer first, then drag it from there.',
      );
    } else if (intakeOpen) toast('Finish the open invoice first, then drop the file again');
    else {
      // Reading takes a while when OneDrive has to download the file first.
      toast('Reading file…');
      void reportStorageProblems(() => takeFiles(files));
    }
  });
}

async function render(): Promise<void> {
  const state = access();
  document.getElementById('account')!.textContent = state === 'ready' ? currentUpn() : '';
  updateHome = undefined;

  if (state === 'ready') {
    updateHome = renderHome(app, {
      snap,
      snapSeries: snapSeveral,
      choose,
      retry: () => void processQueue(),
      signIn: () => void signIn(),
    });
    await refresh();
    return;
  }
  const waiting = (await listInbox()).length + (await listQueue()).filter((q) => q.status !== 'done').length;
  const waitingText =
    waiting > 0 && h('p', { textContent: `${plural(waiting, 'file')} saved on this device, waiting to upload.` });
  const screens = {
    setup: () => [
      h('h2', { textContent: 'Setup needed' }),
      h('p', { textContent: 'Add the Azure client ID and tenant ID to config.ts, then deploy again.' }),
    ],
    'signed-out': () => [
      h('h2', { textContent: 'Welcome' }),
      h('p', { textContent: signInError || 'Sign in once with your office Microsoft account.' }),
      waitingText,
      h('button', { className: 'action primary', textContent: 'Sign in', onclick: () => void signIn() }),
      h('p', { className: 'hint', textContent: 'When Microsoft asks “Stay signed in?”, choose Yes.' }),
    ],
    denied: () => [
      h('h2', { textContent: 'No access' }),
      h('p', { textContent: 'Sorry, this app is only for authorised office users. You are signed in as:' }),
      h('p', { className: 'file-name', dir: 'auto', textContent: currentUpn() ?? '' }),
      waitingText,
      h('button', {
        className: 'action',
        textContent: 'Use another account',
        onclick: () => void signIn({ chooseAccount: true }),
      }),
    ],
  };
  const screen = h('div', { className: 'screen' });
  screen.append(...screens[state]().filter((child) => child !== false));
  app.replaceChildren(screen);
}

async function reportShare(): Promise<void> {
  const shared = new URLSearchParams(location.search).get('shared');
  history.replaceState(null, '', location.pathname);
  if (shared === 'error') {
    await tell('The shared file could not be stored on this device, so it was NOT saved. Please share it again.');
  } else if (shared === 'empty') {
    await tell('The other app did not send a file or a link.');
  }
}

/**
 * The manifest already asks for portrait, but Android applies a changed
 * manifest to an installed app only a day or more later. Chrome may refuse this call.
 */
function lockPortrait(): void {
  const orientation = screen.orientation as ScreenOrientation & {
    lock?(orientation: 'portrait'): Promise<void>;
  };
  const installedOnAndroid =
    /Android/.test(navigator.userAgent) && matchMedia('(display-mode: standalone)').matches;
  if (installedOnAndroid) orientation?.lock?.('portrait').catch(() => {});
}

async function start(): Promise<void> {
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`)
      .catch((error) => console.error('Offline mode is not available', error));
  }

  initQueue({
    onChange: () => void refresh(),
    onUploaded: () => {
      signInNeeded = false;
      toast('Invoice saved ✓');
      navigator.vibrate?.(60);
    },
    onSignInNeeded: async () => {
      signInNeeded = true;
      await refresh();
      if (intakeOpen || document.hidden) return;
      try {
        await trySignInAutomatically();
      } catch (error) {
        console.error('Automatic sign-in failed', error);
      }
    },
    onAccessDenied: () => void render(),
  });

  lockPortrait();
  await releaseHeld();
  await initAuth();
  await render();
  await reportShare();
  enableDrop();

  const resume = () => {
    void refresh();
    if (access() === 'ready') void processQueue();
  };
  addEventListener('online', resume);
  addEventListener('offline', () => void refresh());
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) resume();
  });
  // Coming back from the sign-in page with the Back button restores a stale page.
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) location.reload();
  });

  if (access() === 'ready') {
    // Asks Chrome not to clear waiting files when the phone runs low on space.
    void navigator.storage?.persist?.();
    await reportStorageProblems(processIntake);
  }
}

start().catch(async (error) => {
  console.error(error);
  await tell('MonInvoice could not start. Close it and open it again.');
});
