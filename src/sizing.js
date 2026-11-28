// Small pure helpers for naming and sizing outputs.

export const FORMATS = {
  'image/webp': 'webp',
  'image/jpeg': 'jpg',
  'image/png': 'png',
};

/** Scale (w, h) down to fit inside max × max, never up. max = 0 means "keep size". */
export function fitWithin(w, h, max) {
  const scale = max > 0 ? Math.min(1, max / Math.max(w, h)) : 1;
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

/** Pick the output type for a source file; "same" keeps the source format when the browser can write it. */
export function outputType(choice, sourceType) {
  if (choice !== 'same') return choice;
  return FORMATS[sourceType] ? sourceType : 'image/jpeg';
}

export function outputName(name, mime) {
  const base = name.replace(/\.[^./\\]*$/, '') || 'image';
  return `${base}.${FORMATS[mime]}`;
}

/** Make names unique (case-insensitively, like Windows/macOS do) by adding " (2)", " (3)"… */
export function uniqueNames(names) {
  const used = new Set();
  return names.map((name) => {
    let candidate = name;
    const dot = name.lastIndexOf('.');
    const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${stem} (${n})${ext}`;
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 2 : 1)} MB`;
}

/** Percentage saved (negative when the output is bigger). */
export const savedPercent = (before, after) => (before ? Math.round((1 - after / before) * 100) : 0);
