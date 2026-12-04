import { describe, expect, it } from 'vitest';
import {
  generateReadablePassphrase,
  isPreviewableText,
  normalizeNoteFilename,
  safeFilename,
} from './optical-helpers';

describe('optical-helpers', () => {
  it('generates readable word-digits-word passphrases', () => {
    const code = generateReadablePassphrase();
    expect(code).toMatch(/^[a-z]+-\d{3}-[a-z]+$/);
  });

  it('normalizes note filenames with .txt fallback', () => {
    expect(normalizeNoteFilename('')).toBe('note.txt');
    expect(normalizeNoteFilename('wifi-pass')).toBe('wifi-pass.txt');
    expect(normalizeNoteFilename('secrets.json')).toBe('secrets.json');
    expect(normalizeNoteFilename('..')).toBe('note.txt');
  });

  it('detects previewable text files by mime type or extension', () => {
    expect(isPreviewableText('key.bin', 'text/plain')).toBe(true);
    expect(isPreviewableText('config.bin', 'application/json')).toBe(true);
    expect(isPreviewableText('readme.md', 'application/octet-stream')).toBe(true);
    expect(isPreviewableText('photo.png', 'image/png')).toBe(false);
  });

  it('sanitizes unsafe path characters in filenames', () => {
    expect(safeFilename('a/b:c*?.txt')).toBe('a_b_c__.txt');
    expect(safeFilename('..')).toBe('received-file');
  });
});
