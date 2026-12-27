import { h } from './dom';

let toastTimer: ReturnType<typeof setTimeout> | undefined;

export function toast(message: string): void {
  const element = document.getElementById('toast')!;
  element.textContent = message;
  // Reopened each time, which puts it above any open dialog.
  element.hidePopover();
  element.showPopover();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.hidePopover(), 3000);
}

/** Opens a modal that resolves when `close` is called, or with `onEscape`. */
export function modal<T>(
  className: string,
  onEscape: T,
  content: (close: (value: T) => void) => HTMLElement[],
): Promise<T> {
  return new Promise((resolve) => {
    const dialog = h('dialog', { className });
    const close = (value: T) => {
      if (!dialog.isConnected) return;
      dialog.close();
      dialog.remove();
      resolve(value);
    };
    dialog.append(...content(close));
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      close(onEscape);
    });
    // Chrome skips "cancel" when Escape or Back is pressed twice.
    dialog.addEventListener('close', () => close(onEscape));
    document.body.append(dialog);
    dialog.showModal();
  });
}

export function ask(question: string, yes: string, no: string, fileName?: string): Promise<boolean> {
  return modal('message', false, (close) => [
    h('p', { textContent: question }),
    ...(fileName ? [h('p', { className: 'file-name', dir: 'auto', textContent: fileName })] : []),
    h(
      'div',
      { className: 'buttons' },
      h('button', { textContent: no, onclick: () => close(false) }),
      h('button', { className: 'primary', textContent: yes, onclick: () => close(true) }),
    ),
  ]);
}

export function tell(message: string, fileNames: string[] = []): Promise<void> {
  return modal<void>('message', undefined, (close) => [
    h('p', { textContent: message }),
    ...fileNames.map((name) => h('p', { className: 'file-name', dir: 'auto', textContent: name })),
    h(
      'div',
      { className: 'buttons' },
      h('button', { className: 'primary', textContent: 'OK', onclick: () => close() }),
    ),
  ]);
}

/** "Add details" button that turns into the note field. Most invoices need no note. */
export function optionalNote(onOpen: () => void = () => {}) {
  const input = noteField();
  const button = h('button', { className: 'quiet', textContent: '✎ Add details' });
  button.onclick = () => {
    button.replaceWith(input);
    input.focus();
    onOpen();
  };
  return { button, input };
}

/** Resolves with the note, or null if the user cancelled. */
export function askNote(current: string): Promise<string | null> {
  return modal<string | null>('message', null, (close) => {
    const input = noteField();
    input.value = current;
    input.autofocus = true;
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) close(input.value);
    });
    return [
      h('h2', { textContent: 'Details for the last photo' }),
      input,
      h(
        'div',
        { className: 'buttons' },
        h('button', { textContent: 'Cancel', onclick: () => close(null) }),
        h('button', { className: 'primary', textContent: 'Add', onclick: () => close(input.value) }),
      ),
    ];
  });
}

function noteField(): HTMLInputElement {
  return h('input', {
    type: 'text',
    className: 'note',
    dir: 'auto',
    maxLength: 40,
    placeholder: 'Vendor / note (optional)',
    ariaLabel: 'Vendor / note (optional)',
    autocomplete: 'off',
    enterKeyHint: 'done',
  });
}

export const askDuplicate = (fileName: string) =>
  ask(
    'Looks like this file was already uploaded – upload again?',
    'Upload again',
    'Skip',
    fileName,
  );
