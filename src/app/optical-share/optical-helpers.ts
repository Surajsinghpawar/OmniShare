const PASSPHRASE_WORDS = [
  'amber', 'birch', 'bolt', 'cedar', 'cloud', 'coral', 'crisp', 'dawn',
  'delta', 'ember', 'fern', 'flint', 'frost', 'glade', 'haven', 'jade',
  'lunar', 'lynx', 'maple', 'mint', 'mist', 'north', 'nova', 'olive',
  'orbit', 'peak', 'pine', 'prism', 'pulse', 'ridge', 'river', 'wolf',
] as const;

const TEXT_PREVIEW_EXTENSIONS = new Set([
  'txt', 'md', 'json', 'csv', 'log', 'xml', 'yaml', 'yml', 'env', 'ini', 'toml',
]);

export const MAX_TEXT_PREVIEW_BYTES = 256 * 1024;

export function generateReadablePassphrase(): string {
  const words = PASSPHRASE_WORDS;
  const random = new Uint32Array(3);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(random);
  } else {
    random[0] = Math.floor(Math.random() * 1e9);
    random[1] = Math.floor(Math.random() * 1e9);
    random[2] = Math.floor(Math.random() * 1e9);
  }
  const w1 = words[random[0] % words.length];
  const num = String((random[1] % 900) + 100);
  const w2 = words[random[2] % words.length];
  return `${w1}-${num}-${w2}`;
}

export function normalizeNoteFilename(raw: string): string {
  const cleaned = safeFilename(raw);
  if (!cleaned || cleaned === 'received-file') {
    return 'note.txt';
  }
  return cleaned.includes('.') ? cleaned : `${cleaned}.txt`;
}

export function isPreviewableText(filename: string, mimeType: string): boolean {
  if (mimeType.startsWith('text/') || mimeType === 'application/json') {
    return true;
  }
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  return TEXT_PREVIEW_EXTENSIONS.has(ext);
}

export function safeFilename(filename: string): string {
  const safe = filename.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim();
  return safe && safe !== '.' && safe !== '..' ? safe : 'received-file';
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
