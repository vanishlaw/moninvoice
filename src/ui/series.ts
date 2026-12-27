import { addHeld, releaseHeld, removeHeld, renameHeld } from '../lib/db';
import { buildFileName, sha256 } from '../lib/files';
import { toPage, toPdf } from '../lib/pdf';
import { ask, askNote, modal, tell, toast } from './dialogs';
import { h, plural } from './dom';

interface Shot {
  id: number;
  time: number;
  note: string;
  thumbnail: string;
}

/**
 * A live camera where every photo becomes its own invoice. Shots are stored at
 * once but held back from upload until the camera closes, so that a bad one
 * can still be deleted: the app never deletes anything in OneDrive.
 */
export async function snapSeries(): Promise<void> {
  const video = h('video', { autoplay: true, muted: true, playsInline: true });
  let stream: MediaStream | undefined;

  const startCamera = async () => {
    stream?.getTracks().forEach((track) => track.stop());
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 3840 }, height: { ideal: 2160 } },
    });
    video.srcObject = stream;
  };
  // Android can take the camera away while another app is in front.
  const onVisible = () => {
    if (document.hidden || stream?.active) return;
    startCamera().catch((error) => console.error('Camera did not restart', error));
  };

  try {
    await startCamera();
  } catch (error) {
    console.error('Camera not available', error);
    await tell(
      'The camera could not be opened. Allow the camera for this site in Chrome’s settings, or use “Snap invoice”.',
    );
    return;
  }
  document.addEventListener('visibilitychange', onVisible);

  const shots: Shot[] = [];
  let saving: Promise<void> = Promise.resolve();

  try {
    await modal<void>('series', undefined, (close) => {
      const count = h('strong', { role: 'status' });
      const strip = h('ul', { className: 'strip' });
      const shutter = h('button', { className: 'shutter', ariaLabel: 'Take photo', disabled: true });
      const details = h('button', { className: 'details-button', textContent: '✎ Add details' });
      const done = h('button', { className: 'primary', textContent: 'Done', onclick: () => close() });
      video.onplaying = () => (shutter.disabled = false);

      const show = () => {
        details.disabled = !shots.length;
        count.textContent = shots.length ? plural(shots.length, 'invoice') : 'Each photo is a separate invoice';
        strip.replaceChildren(
          ...shots.map((shot, index) =>
            h(
              'li',
              {},
              h('img', { src: shot.thumbnail, alt: `Invoice ${index + 1}` }),
              h('button', {
                textContent: '✕',
                ariaLabel: `Delete invoice ${index + 1}`,
                onclick: async () => {
                  if (!(await ask('Delete this photo?', 'Delete', 'Keep'))) return;
                  await removeHeld(shot.id);
                  URL.revokeObjectURL(shot.thumbnail);
                  shots.splice(shots.indexOf(shot), 1);
                  show();
                },
              }),
            ),
          ),
        );
        strip.scrollLeft = strip.scrollWidth;
      };

      shutter.onclick = async () => {
        shutter.disabled = true;
        const time = Date.now();
        const frame = await createImageBitmap(video).catch(() => null);
        shutter.disabled = false;
        if (!frame) return void tell('This photo could not be taken. Please try again.');
        navigator.vibrate?.(30);
        video.animate([{ opacity: 0.2 }, { opacity: 1 }], 200);
        // The next photo can be taken while this one is being stored.
        saving = saving
          .then(() => store(frame, time))
          .then((shot) => {
            shots.push(shot);
            show();
          })
          .catch(async (error) => {
            console.error('Photo not saved', error);
            await tell('The last photo could not be stored on this device, so it was NOT saved. Please take it again.');
          });
      };

      details.onclick = async () => {
        await saving;
        const shot = shots.at(-1);
        if (!shot) return;
        const note = await askNote(shot.note);
        if (note === null) return;
        await renameHeld(shot.id, buildFileName({ source: 'camera', time: shot.time, note }));
        shot.note = note;
        toast('Details added to the last photo');
      };

      show();
      return [
        h('div', { className: 'series-top' }, count, done),
        video,
        h('div', { className: 'series-bottom' }, strip, shutter, details),
      ];
    });
  } finally {
    document.removeEventListener('visibilitychange', onVisible);
    stream?.getTracks().forEach((track) => track.stop());
    await saving;
    shots.forEach((shot) => URL.revokeObjectURL(shot.thumbnail));
    await releaseHeld();
  }
}

async function store(frame: ImageBitmap, time: number): Promise<Shot> {
  const page = await toPage(frame);
  frame.close();
  const blob = await toPdf([page]);
  const id = await addHeld({
    fileName: buildFileName({ source: 'camera', time }),
    type: blob.type,
    hash: await sha256(blob),
    createdAt: time,
    status: 'held',
    blob,
  });
  return { id, time, note: '', thumbnail: URL.createObjectURL(page.jpeg) };
}
