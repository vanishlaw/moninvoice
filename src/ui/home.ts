import type { QueueItem } from '../lib/db';
import { h, plural } from './dom';

const LIST_LENGTH = 15;

const timeFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jerusalem',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

export interface HomeActions {
  snap(): void;
  snapSeries(): void;
  choose(): void;
  retry(): void;
  signIn(): void;
}

const hint = (text: string) => h('small', { textContent: text });

/** Builds the home screen once and returns a function that updates its list. */
export function renderHome(root: HTMLElement, actions: HomeActions) {
  const banner = h('div', { className: 'banner', hidden: true });
  const list = h('ul', { className: 'uploads' });
  const empty = h('p', { className: 'empty', textContent: 'Nothing uploaded yet.' });

  root.replaceChildren(
    banner,
    h(
      'div',
      { className: 'actions' },
      h('button', { className: 'action primary', onclick: actions.snap }, 'Snap invoice', hint('One invoice, one or more pages')),
      h(
        'button',
        { className: 'action series-action', onclick: actions.snapSeries },
        'Snap several',
        hint('Each photo is a separate invoice'),
      ),
      h('button', { className: 'action', onclick: actions.choose }, 'Choose file'),
    ),
    h(
      'div',
      { className: 'drop-zone' },
      h('strong', { textContent: 'Drop files here' }),
      h('span', { textContent: 'PDF files and images' }),
    ),
    h('section', {}, h('h2', { textContent: 'Last uploads' }), empty, list),
  );

  return (queue: QueueItem[], state: { uploadingId?: number; signInNeeded: boolean; online: boolean }) => {
    const pending = queue.filter((item) => item.status !== 'done').reverse();
    const done = queue.filter((item) => item.status === 'done').reverse();
    // Pending files are always listed, even if there are more than 15.
    const shown = [...pending, ...done.slice(0, Math.max(0, LIST_LENGTH - pending.length))];

    empty.hidden = shown.length > 0;
    list.replaceChildren(...shown.map((item) => row(item, item.id === state.uploadingId, actions.retry)));

    banner.hidden = false;
    if (!state.online) {
      banner.replaceChildren('You are offline. New invoices wait here and upload when you reconnect.');
    } else if (state.signInNeeded) {
      banner.replaceChildren(
        `Sign in again to upload ${plural(pending.length, 'waiting file')}.`,
        h('button', { textContent: 'Sign in', onclick: actions.signIn }),
      );
    } else {
      banner.hidden = true;
    }
  };
}

function row(item: QueueItem, uploading: boolean, retry: () => void): HTMLLIElement {
  const status = uploading
    ? '⏳ uploading'
    : { done: '✓ uploaded', held: '⏳ waiting', waiting: '⏳ waiting', failed: '✗ failed' }[item.status];
  return h(
    'li',
    { className: uploading ? 'waiting' : item.status },
    h('span', { className: 'file-name', dir: 'auto', textContent: item.fileName }),
    h(
      'span',
      { className: 'details' },
      h('span', { textContent: timeFormat.format(item.createdAt) }),
      h('span', { className: 'status', textContent: status }),
    ),
    !uploading && item.error && h('span', { className: 'error', textContent: item.error }),
    !uploading && item.status !== 'done' && h('button', { textContent: 'Retry', onclick: retry }),
  );
}
