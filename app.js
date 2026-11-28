import { createZip } from './src/zip.js';
import { readPrivacyInfo } from './src/exif.js';
import { fitWithin, outputName, outputType, uniqueNames, formatBytes, savedPercent } from './src/sizing.js';

const $ = (s) => document.querySelector(s);
const items = []; // { file, privacy, result?: {blob, url, name, width, height, srcWidth, srcHeight}, error? }
let generation = 0; // bumps whenever settings change, so stale encodes are discarded

const settings = () => ({
  type: $('#format').value,
  quality: Number($('#quality').value) / 100,
  max: Number($('#max').value),
});

async function encode(file, { type, quality, max }) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const { width, height } = fitWithin(bitmap.width, bitmap.height, max);
  const mime = outputType(type, file.type);
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  if (mime === 'image/jpeg') {
    ctx.fillStyle = '#fff'; // JPEG has no transparency: flatten onto white rather than black
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(bitmap, 0, 0, width, height);
  const result = { width, height, srcWidth: bitmap.width, srcHeight: bitmap.height };
  bitmap.close();
  const blob = await canvas.convertToBlob({ type: mime, quality });
  if (blob.type !== mime) throw new Error(`this browser can't write ${mime.split('/')[1].toUpperCase()}; pick another format`);
  return { ...result, blob, url: URL.createObjectURL(blob), name: outputName(file.name, mime) };
}

async function addFiles(fileList) {
  const files = [...fileList].filter((f) => f.type.startsWith('image/') || /\.(heic|avif|jxl)$/i.test(f.name));
  for (const file of files) {
    const head = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer()); // EXIF lives at the start
    items.push({ file, privacy: readPrivacyInfo(head) });
  }
  if (files.length) processAll();
}

async function processAll() {
  const gen = ++generation;
  const opts = settings();
  for (const item of items) {
    if (item.result) URL.revokeObjectURL(item.result.url);
    item.result = null;
    item.error = null;
  }
  render();
  for (const item of items) {
    try {
      const result = await encode(item.file, opts);
      if (gen !== generation) return URL.revokeObjectURL(result.url);
      item.result = result;
    } catch (e) {
      if (gen !== generation) return;
      item.error = e.name === 'InvalidStateError' || e.name === 'EncodingError' ? "couldn't read this image in this browser" : e.message;
    }
    render();
  }
}

function privacyNote(p) {
  const bits = [];
  if (p.hasGps) bits.push(p.gps ? `GPS location (${p.gps.lat.toFixed(4)}, ${p.gps.lon.toFixed(4)})` : 'GPS location');
  if (p.camera) bits.push(`camera "${p.camera}"`);
  return bits.length ? `Removed hidden ${bits.join(' and ')}` : '';
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

function render() {
  const names = uniqueNames(items.map((i) => i.result?.name ?? i.file.name));
  $('#results').innerHTML = items
    .map((item, idx) => {
      const r = item.result;
      const note = privacyNote(item.privacy);
      let meta;
      if (item.error) meta = `<div class="error">✗ ${esc(item.error)}</div>`;
      else if (!r) meta = `<div class="meta">${formatBytes(item.file.size)} · working…</div>`;
      else {
        const pct = savedPercent(item.file.size, r.blob.size);
        const dims = r.width !== r.srcWidth ? `${r.srcWidth}×${r.srcHeight} → ${r.width}×${r.height}` : `${r.width}×${r.height}`;
        meta = `<div class="meta">${formatBytes(item.file.size)} → ${formatBytes(r.blob.size)} <span class="saved ${pct < 0 ? 'worse' : ''}">${pct < 0 ? `+${-pct}% bigger` : `−${pct}%`}</span> · ${dims}</div>`;
      }
      return `<li class="item">
        ${r ? `<img src="${r.url}" alt="">` : '<img alt="">'}
        <div>
          <div class="name" title="${esc(item.file.name)}">${esc(item.file.name)}</div>
          ${meta}
          ${note ? `<span class="privacy">🛡 ${esc(note)}</span>` : ''}
        </div>
        ${r ? `<a class="dl" href="${r.url}" download="${esc(names[idx])}">Download</a>` : ''}
      </li>`;
    })
    .join('');

  const done = items.filter((i) => i.result);
  $('#summary').hidden = items.length === 0;
  const before = done.reduce((n, i) => n + i.file.size, 0);
  const after = done.reduce((n, i) => n + i.result.blob.size, 0);
  $('#totals').textContent = `${done.length}/${items.length} images · ${formatBytes(before)} → ${formatBytes(after)} (−${savedPercent(before, after)}%)`;
  $('#zip').disabled = done.length === 0;
}

async function downloadZip() {
  const done = items.filter((i) => i.result);
  const names = uniqueNames(done.map((i) => i.result.name));
  const files = await Promise.all(done.map(async (i, k) => ({ name: names[k], data: new Uint8Array(await i.result.blob.arrayBuffer()) })));
  const url = URL.createObjectURL(new Blob([createZip(files)], { type: 'application/zip' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: 'pixelpress-images.zip' });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// ---- wiring ----
const drop = $('#drop');
drop.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), $('#files').click()));
$('#files').addEventListener('change', (e) => {
  addFiles(e.target.files);
  e.target.value = '';
});
['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => (e.preventDefault(), drop.classList.add('over'))));
['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, () => drop.classList.remove('over')));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  addFiles(e.dataTransfer.files);
});
document.addEventListener('paste', (e) => addFiles([...e.clipboardData.files]));

let debounce;
$('#quality').addEventListener('input', (e) => {
  $('#quality-out').textContent = e.target.value;
  clearTimeout(debounce);
  debounce = setTimeout(() => items.length && processAll(), 250);
});
['#format', '#max'].forEach((s) => $(s).addEventListener('change', () => items.length && processAll()));
$('#zip').addEventListener('click', downloadZip);
$('#clear').addEventListener('click', () => {
  generation++;
  for (const i of items) if (i.result) URL.revokeObjectURL(i.result.url);
  items.length = 0;
  render();
});
