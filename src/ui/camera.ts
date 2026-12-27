import { addPage, clearPages, isKnownHash, listPages, queueFromPages, removePage } from '../lib/db';
import { buildFileName, sha256 } from '../lib/files';
import { toPage, toPdf } from '../lib/pdf';
import { ask, askDuplicate, modal, optionalNote, tell } from './dialogs';
import { h, plural } from './dom';

/** Shrinks and stores new shots right away: Android may close the page at any time. */
export async function storePhotos(photos: File[]): Promise<void> {
  for (const photo of photos) {
    try {
      await addPage(await toPage(photo));
    } catch (error) {
      console.error('Photo not added', error);
      await tell('This photo could not be added. Please take it again.');
    }
  }
}

/** Page strip with Add page, Delete and Save. Resolves when it is closed. */
export async function editPages(takePhotos: () => Promise<File[]>): Promise<void> {
  let thumbnails: string[] = [];
  const releaseThumbnails = () => {
    thumbnails.forEach((url) => URL.revokeObjectURL(url));
    thumbnails = [];
  };

  await modal<void>('sheet camera', undefined, (close) => {
    const title = h('h2');
    const strip = h('ul', { className: 'strip' });
    const note = optionalNote();
    const add = h('button', { textContent: '＋ Add page' });
    const save = h('button', { className: 'primary', textContent: 'Save' });
    const discard = h('button', { className: 'quiet', textContent: 'Discard' });
    const buttons = [add, save, discard];

    const refresh = async () => {
      const pages = await listPages();
      if (!pages.length) return close();
      releaseThumbnails();
      title.textContent = plural(pages.length, 'page');
      strip.replaceChildren(
        ...pages.map((page, index) => {
          const url = URL.createObjectURL(page.jpeg);
          thumbnails.push(url);
          return h(
            'li',
            {},
            h('img', { src: url, alt: `Page ${index + 1}` }),
            h('button', {
              textContent: 'Delete',
              ariaLabel: `Delete page ${index + 1}`,
              onclick: () => busy(() => removePage(page.id!)),
            }),
          );
        }),
      );
      strip.lastElementChild?.scrollIntoView({ inline: 'end' });
    };

    const busy = async (work: () => Promise<unknown>, label?: string) => {
      if (label) title.textContent = label;
      buttons.forEach((button) => (button.disabled = true));
      try {
        await work();
      } catch (error) {
        console.error(error);
        await tell('That did not work. Your pages are still here, please try again.');
      } finally {
        buttons.forEach((button) => (button.disabled = false));
        await refresh();
      }
    };

    add.onclick = async () => {
      const photos = await takePhotos();
      if (photos.length) await busy(() => storePhotos(photos), 'Adding page…');
    };
    save.onclick = () => busy(() => savePages(note.input.value), 'Saving…');
    discard.onclick = async () => {
      if (await ask('Discard these pages?', 'Discard', 'Keep')) await busy(clearPages);
    };
    void refresh();
    return [title, strip, note.button, h('div', { className: 'buttons' }, add, save), discard];
  });
  releaseThumbnails();
}

async function savePages(note: string): Promise<void> {
  const time = Date.now();
  const fileName = buildFileName({ source: 'camera', time, note });
  const blob = await toPdf(await listPages());
  const hash = await sha256(blob);
  if ((await isKnownHash(hash)) && !(await askDuplicate(fileName))) return;
  await queueFromPages({
    fileName,
    type: blob.type,
    hash,
    createdAt: time,
    status: 'waiting',
    blob,
  });
}
