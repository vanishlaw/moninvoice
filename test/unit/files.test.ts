import { describe, expect, it } from 'vitest';
import { buildFileName, isAccepted, israelTimestamp, linkFileText, sanitize } from '../../src/lib/files';

const pdf = (name: string) => ({ name, type: 'application/pdf' });

describe('israelTimestamp', () => {
  it('uses Israel winter and summer time', () => {
    expect(israelTimestamp(Date.UTC(2026, 11, 25, 8, 5))).toBe('2026-12-25_1005');
    expect(israelTimestamp(Date.UTC(2026, 6, 1, 8, 5))).toBe('2026-07-01_1105');
  });
  it('writes midnight as 00 and moves to the next day', () => {
    expect(israelTimestamp(Date.UTC(2026, 11, 31, 22, 0))).toBe('2027-01-01_0000');
  });
});

describe('sanitize', () => {
  it('strips what OneDrive forbids', () => {
    expect(sanitize(' a"*:<>?/\\|b ', 80)).toBe('ab');
  });
  it('strips direction marks and control characters, keeps Hebrew', () => {
    expect(sanitize('\u200Fחשבונית\u202A 12\n3', 80)).toBe('חשבונית 123');
  });
  it('caps the length and leaves no trailing dot or space', () => {
    expect(sanitize('abc. def', 4)).toBe('abc');
    expect(sanitize('x'.repeat(500), 80)).toHaveLength(80);
  });
});

describe('buildFileName', () => {
  const time = Date.UTC(2026, 11, 25, 8, 5);
  it('follows the pattern', () => {
    expect(buildFileName({ source: 'share', time, original: pdf('Bezeq.PDF') })).toBe(
      '2026-12-25_1005_share_Bezeq.pdf',
    );
    expect(buildFileName({ source: 'camera', time })).toBe('2026-12-25_1005_camera_photo.pdf');
  });
  it('appends the note', () => {
    expect(buildFileName({ source: 'camera', time, note: ' בזק: דצמבר ' })).toBe(
      '2026-12-25_1005_camera_photo_בזק דצמבר.pdf',
    );
  });
  it('adds a missing extension from the type and keeps dots in the name', () => {
    expect(buildFileName({ source: 'upload', time, original: pdf('invoice.v2') })).toBe(
      '2026-12-25_1005_upload_invoice.v2.pdf',
    );
  });
  it('survives a name with nothing usable in it', () => {
    expect(buildFileName({ source: 'upload', time, original: pdf('???.pdf') })).toBe(
      '2026-12-25_1005_upload_file.pdf',
    );
  });
});

describe('isAccepted', () => {
  it('takes PDFs and images, by type or by extension', () => {
    expect(isAccepted(pdf('a.pdf'))).toBe(true);
    expect(isAccepted({ name: 'a.heic', type: '' })).toBe(true);
    expect(isAccepted({ name: 'a.pdf', type: 'application/octet-stream' })).toBe(true);
  });
  it('refuses everything else', () => {
    expect(isAccepted({ name: 'a.docx', type: '' })).toBe(false);
    expect(isAccepted({ name: 'a.txt', type: 'text/plain' })).toBe(false);
  });
});

describe('linkFileText', () => {
  it('writes a link once', () => {
    const url = 'https://example.com/i/1';
    expect(linkFileText({ title: 'Invoice', text: `Here: ${url}`, url })).toBe(`Invoice\nHere: ${url}\n`);
    expect(linkFileText({ title: '', text: '', url })).toBe(`${url}\n`);
  });
  it('ignores a title without text or link', () => {
    expect(linkFileText({ title: 'IMG_1.jpg', text: '', url: '' })).toBe('');
  });
});
