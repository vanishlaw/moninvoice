import type { Source } from './db';

const MIME_BY_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  heic: 'image/heic',
  heif: 'image/heif',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  avif: 'image/avif',
};

const MAX_NAME = 80;
const MAX_NOTE = 40;

function splitName(name: string): { base: string; extension: string } {
  const match = /^(.*)\.([a-z0-9]+)$/i.exec(name);
  const extension = match?.[2].toLowerCase() ?? '';
  return extension in MIME_BY_EXTENSION || extension === 'txt'
    ? { base: match![1], extension }
    : { base: name, extension: '' };
}

/** PDF or image. The extension decides when the browser doesn't know the type. */
export function isAccepted(file: { name: string; type: string }): boolean {
  if (file.type === 'application/pdf' || file.type.startsWith('image/')) return true;
  const { extension } = splitName(file.name);
  const typeUnknown = file.type === '' || file.type === 'application/octet-stream';
  return typeUnknown && extension in MIME_BY_EXTENSION;
}

export function contentType(file: { name: string; type: string }): string {
  return file.type || MIME_BY_EXTENSION[splitName(file.name).extension] || 'application/octet-stream';
}

function extensionFor(file: { name: string; type: string }): string {
  const { extension } = splitName(file.name);
  if (extension) return extension;
  const known = Object.entries(MIME_BY_EXTENSION).find(([, mime]) => mime === file.type);
  return known?.[0] ?? (/^image\/([a-z0-9]+)/.exec(file.type)?.[1] || 'bin');
}

/** Removes what OneDrive forbids, plus invisible control and direction marks. */
export function sanitize(text: string, maxLength: number): string {
  const clean = text
    .normalize('NFC')
    .replace(/["*:<>?/\\|]/g, '')
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return [...clean].slice(0, maxLength).join('').replace(/[\s.]+$/, '');
}

/** YYYY-MM-DD_HHmm in Israel, whatever time zone the device is set to. */
export function israelTimestamp(time: number): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Jerusalem',
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
      .formatToParts(time)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}_${parts.hour}${parts.minute}`;
}

export function buildFileName(input: {
  source: Source;
  time: number;
  /** Omit for camera captures. */
  original?: { name: string; type: string };
  note?: string;
}): string {
  const { source, time, original, note = '' } = input;
  const base = original ? sanitize(splitName(original.name).base, MAX_NAME) || 'file' : 'photo';
  const extension = original ? extensionFor(original) : 'pdf';
  const parts = [israelTimestamp(time), source, base];
  const cleanNote = sanitize(note, MAX_NOTE);
  if (cleanNote) parts.push(cleanNote);
  return `${parts.join('_')}.${extension}`;
}

export async function sha256(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Content of the .txt file for shared text or links; '' if there is nothing. */
export function linkFileText(shared: { title: string; text: string; url: string }): string {
  const text = shared.text.trim();
  const url = shared.url.trim();
  if (!text && !url) return '';
  const lines = [shared.title.trim(), text, text.includes(url) ? '' : url];
  return [...new Set(lines.filter(Boolean))].join('\n') + '\n';
}
