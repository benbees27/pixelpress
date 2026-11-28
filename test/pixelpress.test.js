import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32 as nodeCrc32 } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, createZip } from '../src/zip.js';
import { readPrivacyInfo } from '../src/exif.js';
import { fitWithin, outputName, outputType, uniqueNames, formatBytes, savedPercent } from '../src/sizing.js';

const enc = new TextEncoder();

test('crc32 matches zlib', () => {
  for (const s of ['', 'a', 'hello world', 'x'.repeat(10_000)]) assert.equal(crc32(enc.encode(s)), nodeCrc32(s));
});

test('zip has correct structure and opens with a real unzip implementation', () => {
  const files = [
    { name: 'photo.webp', data: enc.encode('fake image bytes') },
    { name: 'café ☕.jpg', data: new Uint8Array(5000).map((_, i) => i % 251) },
  ];
  const zip = createZip(files, new Date(2026, 10, 28, 12, 30, 10));
  const v = new DataView(zip.buffer);
  assert.equal(v.getUint32(0, true), 0x04034b50);
  const end = zip.length - 22;
  assert.equal(v.getUint32(end, true), 0x06054b50);
  assert.equal(v.getUint16(end + 10, true), 2);

  // Cross-check with Python's zipfile when available (it validates CRCs and offsets).
  const dir = mkdtempSync(join(tmpdir(), 'pixelpress-'));
  try {
    const path = join(dir, 'out.zip');
    writeFileSync(path, zip);
    let report;
    try {
      report = execFileSync('python', ['-I', '-c', 'import sys,zipfile; sys.stdout.reconfigure(encoding="utf-8"); z=zipfile.ZipFile(sys.argv[1]); print(z.testzip()); print("|".join(i.filename+":"+str(i.file_size) for i in z.infolist()))', path], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    } catch (e) {
      if (e.code === 'ENOENT') return; // python not installed: structure checks above still ran
      throw e;
    }
    assert.equal(report.trim().replace(/\r/g, ''), 'None\nphoto.webp:16|café ☕.jpg:5000');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Build a minimal JPEG whose EXIF holds a camera model and a GPS position. */
function exifJpeg({ littleEndian = true, model = 'Pixel 9', gps = true } = {}) {
  const le = littleEndian;
  const modelBytes = enc.encode(`${model}\0`);
  const gpsAt = 38 + modelBytes.length + (modelBytes.length % 2);
  const rationalsAt = gpsAt + 2 + 4 * 12 + 4;
  const size = gps ? rationalsAt + 48 : gpsAt;
  const t = new DataView(new ArrayBuffer(size));
  const bytes = new Uint8Array(t.buffer);
  bytes.set(enc.encode(le ? 'II' : 'MM'), 0);
  t.setUint16(2, 42, le);
  t.setUint32(4, 8, le);
  const entry = (at, tag, type, count, value) => {
    t.setUint16(at, tag, le);
    t.setUint16(at + 2, type, le);
    t.setUint32(at + 4, count, le);
    t.setUint32(at + 8, value, le);
  };
  t.setUint16(8, gps ? 2 : 1, le);
  entry(10, 0x0110, 2, modelBytes.length, 38);
  if (gps) entry(22, 0x8825, 4, 1, gpsAt);
  bytes.set(modelBytes, 38);
  if (gps) {
    t.setUint16(gpsAt, 4, le);
    const e = gpsAt + 2;
    entry(e, 1, 2, 2, 0);
    bytes.set(enc.encode('N'), e + 8);
    entry(e + 12, 2, 5, 3, rationalsAt);
    entry(e + 24, 3, 2, 2, 0);
    bytes.set(enc.encode('W'), e + 32);
    entry(e + 36, 4, 5, 3, rationalsAt + 24);
    // 37° 46' 29.88" N, 122° 25' 10" W (San Francisco)
    [[37, 1], [46, 1], [2988, 100], [122, 1], [25, 1], [1000, 100]].forEach(([n, d], k) => {
      t.setUint32(rationalsAt + k * 8, n, le);
      t.setUint32(rationalsAt + k * 8 + 4, d, le);
    });
  }
  const app1Len = 2 + 6 + bytes.length;
  return Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, app1Len >> 8, app1Len & 0xff, ...enc.encode('Exif'), 0, 0, ...bytes, 0xff, 0xda, 0, 2, 0xff, 0xd9]);
}

test('finds GPS position and camera in EXIF (both byte orders)', () => {
  for (const littleEndian of [true, false]) {
    const info = readPrivacyInfo(exifJpeg({ littleEndian }));
    assert.equal(info.hasGps, true);
    assert.equal(info.camera, 'Pixel 9');
    assert.ok(Math.abs(info.gps.lat - 37.774967) < 1e-5, `lat ${info.gps.lat}`);
    assert.ok(Math.abs(info.gps.lon + 122.419444) < 1e-5, `lon ${info.gps.lon}`);
  }
});

test('photos without GPS, non-JPEGs and garbage are handled quietly', () => {
  assert.deepEqual(readPrivacyInfo(exifJpeg({ gps: false })), { gps: null, hasGps: false, camera: 'Pixel 9' });
  assert.equal(readPrivacyInfo(enc.encode('\x89PNG....')).hasGps, false);
  assert.equal(readPrivacyInfo(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 1, 2, 3])).hasGps, false);
  const truncated = exifJpeg().subarray(0, 60);
  assert.doesNotThrow(() => readPrivacyInfo(truncated));
});

test('sizing and naming helpers', () => {
  assert.deepEqual(fitWithin(4000, 3000, 1920), { width: 1920, height: 1440 });
  assert.deepEqual(fitWithin(800, 600, 1920), { width: 800, height: 600 }, 'never upscales');
  assert.deepEqual(fitWithin(3000, 4000, 0), { width: 3000, height: 4000 });
  assert.equal(outputName('IMG_001.HEIC.jpeg', 'image/webp'), 'IMG_001.HEIC.webp');
  assert.equal(outputName('.hidden', 'image/png'), 'image.png');
  assert.equal(outputType('same', 'image/gif'), 'image/jpeg');
  assert.equal(outputType('same', 'image/png'), 'image/png');
  assert.deepEqual(uniqueNames(['a.webp', 'A.webp', 'a.webp', 'a (2).webp']), ['a.webp', 'A (2).webp', 'a (3).webp', 'a (2) (2).webp']);
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(3.5 * 1024 * 1024), '3.50 MB');
  assert.equal(savedPercent(1000, 250), 75);
  assert.equal(savedPercent(1000, 1200), -20);
});
