import { isKnownHash, queueFromInbox, removeFromInbox, type InboxItem } from '../lib/db';
import { buildFileName, contentType, isAccepted, sha256 } from '../lib/files';
import { askDuplicate, modal, noteField, tell, toast } from './dialogs';
import { h, plural } from './dom';

const COUNTDOWN_SECONDS = 5;

/**
 * Shows the files that arrived, with the note field, and queues them.
 * Shared files go out by themselves after a few seconds, unless the user
 * starts a note or one of them looks like a duplicate.
 */
export async function reviewInbox(inbox: InboxItem[]): Promise<void> {
  const accepted = inbox.filter((item) => item.isLink || isAccepted(item));
  const usable = accepted.filter((item) => item.blob.size > 0);
  const refused = inbox.filter((item) => !usable.includes(item));
  if (refused.length) {
    await tell(
      'Not saved. MonInvoice only takes PDF files and images that are not empty:',
      refused.map((item) => item.name),
    );
    for (const item of refused) await removeFromInbox(item.id!);
  }
  if (!usable.length) return;

  const files = await Promise.all(
    usable.map(async (item) => {
      const hash = await sha256(item.blob);
      return { item, hash, known: await isKnownHash(hash) };
    }),
  );
  const automatic = files.every(({ item, known }) => item.source === 'share' && !known);

  const note = await showSheet(usable, automatic);
  if (note === null) {
    for (const { item } of files) await removeFromInbox(item.id!);
    return;
  }

  let skipped = 0;
  for (const { item, hash } of files) {
    const fileName = buildFileName({ source: item.source, time: item.addedAt, original: item, note });
    // Checked again here: the same file can be in the batch twice.
    if ((await isKnownHash(hash)) && !(await askDuplicate(item.name))) {
      await removeFromInbox(item.id!);
      skipped++;
      continue;
    }
    await queueFromInbox(item.id!, {
      fileName,
      type: contentType(item),
      hash,
      createdAt: item.addedAt,
      status: 'waiting',
      blob: item.blob,
    });
  }
  if (skipped) toast(`${plural(skipped, 'file')} skipped`);
}

/** Resolves with the note, or null if the user cancelled. */
async function showSheet(items: InboxItem[], automatic: boolean): Promise<string | null> {
  const note = noteField();
  let timer: ReturnType<typeof setInterval> | undefined;
  let onHidden: (() => void) | undefined;

  const value = await modal<string | null>('sheet', null, (close) => {
    const upload = h('button', {
      className: 'primary',
      textContent: 'Upload',
      onclick: () => close(note.value),
    });
    note.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) close(note.value);
    });

    if (automatic) {
      let left = COUNTDOWN_SECONDS;
      const show = () => (upload.textContent = `Upload (${left})`);
      show();
      timer = setInterval(() => {
        left--;
        if (left > 0) show();
        else close(note.value);
      }, 1000);
      const pause = () => {
        clearInterval(timer);
        timer = undefined;
        upload.textContent = 'Upload';
      };
      note.addEventListener('pointerdown', pause);
      note.addEventListener('input', pause);
      onHidden = () => {
        if (document.hidden && timer !== undefined) close(note.value);
      };
      document.addEventListener('visibilitychange', onHidden);
    }

    return [
      h('h2', { textContent: `Upload ${plural(items.length, 'file')}` }),
      h(
        'ul',
        { className: 'names' },
        ...items.map((item) => h('li', { dir: 'auto', textContent: item.name })),
      ),
      note,
      h(
        'div',
        { className: 'buttons' },
        h('button', { textContent: 'Cancel', onclick: () => close(null) }),
        upload,
      ),
    ];
  });

  clearInterval(timer);
  if (onHidden) document.removeEventListener('visibilitychange', onHidden);
  return value;
}
