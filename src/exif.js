// Reads the privacy-relevant bits of a JPEG's EXIF block (GPS position, camera model) so the UI can
// tell people what re-encoding removed. Read-only and defensive: malformed data yields "nothing found".

const GPS_IFD = 0x8825;
const MODEL = 0x0110;
const MAKE = 0x010f;

/** @returns {{gps: {lat: number, lon: number} | null, hasGps: boolean, camera: string | null}} */
export function readPrivacyInfo(bytes) {
  const none = { gps: null, hasGps: false, camera: null };
  try {
    const tiff = findExif(bytes);
    return tiff ? parseTiff(bytes, tiff) : none;
  } catch {
    return none;
  }
}

/** Offset of the TIFF header inside the APP1 "Exif" segment, or 0 when there is none. */
function findExif(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return 0; // not a JPEG
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return 0;
    const marker = b[i + 1];
    if (marker === 0xff) {
      i++; // fill byte
      continue;
    }
    if (marker === 0xda || marker === 0xd9) return 0; // image data starts: no EXIF before it
    const len = (b[i + 2] << 8) | b[i + 3];
    if (len < 2) return 0;
    if (marker === 0xe1 && len >= 14 && String.fromCharCode(...b.subarray(i + 4, i + 8)) === 'Exif' && b[i + 8] === 0 && b[i + 9] === 0) {
      return i + 10;
    }
    i += 2 + len;
  }
  return 0;
}

function parseTiff(b, start) {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const order = String.fromCharCode(b[start], b[start + 1]);
  if (order !== 'II' && order !== 'MM') return { gps: null, hasGps: false, camera: null };
  const le = order === 'II';
  const u16 = (o) => view.getUint16(start + o, le);
  const u32 = (o) => view.getUint32(start + o, le);
  if (u16(2) !== 42) return { gps: null, hasGps: false, camera: null };

  const readIfd = (off) => {
    const entries = new Map();
    const count = u16(off);
    if (count > 1000) throw new Error('implausible IFD');
    for (let k = 0; k < count; k++) {
      const e = off + 2 + k * 12;
      entries.set(u16(e), { type: u16(e + 2), count: u32(e + 4), valueAt: e + 8 });
    }
    return entries;
  };
  const ascii = (entry) => {
    if (!entry || entry.type !== 2) return null;
    const at = entry.count <= 4 ? entry.valueAt : u32(entry.valueAt);
    let s = '';
    for (let k = 0; k < entry.count && start + at + k < b.length; k++) {
      const ch = b[start + at + k];
      if (ch === 0) break;
      s += String.fromCharCode(ch);
    }
    return s.trim() || null;
  };
  const rationals = (entry) => {
    if (!entry || entry.type !== 5 || entry.count < 3) return null;
    const at = u32(entry.valueAt);
    return [0, 1, 2].map((k) => {
      const den = u32(at + k * 8 + 4);
      return den ? u32(at + k * 8) / den : 0;
    });
  };

  const ifd0 = readIfd(u32(4));
  const make = ascii(ifd0.get(MAKE));
  const model = ascii(ifd0.get(MODEL));
  const camera = model ? (make && !model.startsWith(make) ? `${make} ${model}` : model) : make;

  const gpsPtr = ifd0.get(GPS_IFD);
  if (!gpsPtr) return { gps: null, hasGps: false, camera };
  const g = readIfd(u32(gpsPtr.valueAt));
  const lat = rationals(g.get(2));
  const lon = rationals(g.get(4));
  if (!lat || !lon) return { gps: null, hasGps: g.size > 0, camera };
  const dms = ([d, m, s]) => d + m / 60 + s / 3600;
  const sign = (ref, neg) => (ascii(ref) === neg ? -1 : 1);
  return {
    hasGps: true,
    gps: { lat: sign(g.get(1), 'S') * dms(lat), lon: sign(g.get(3), 'W') * dms(lon) },
    camera,
  };
}
