/**
 * Just enough PNG and WebP parsing to check a screenshot without a decoder:
 * real format (by signature, not by file extension), pixel size, and whether
 * the file carries metadata that should have been stripped.
 */

export interface ImageInfo {
  format: 'png' | 'webp';
  width: number;
  height: number;
  /** Human-readable text found in metadata chunks (PNG tEXt/iTXt), for the privacy scan. */
  text: string[];
  /** Metadata chunks that must not ship: EXIF, XMP. */
  metadata: string[];
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readPng(bytes: Buffer): ImageInfo | undefined {
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return undefined;
  if (bytes.toString('latin1', 12, 16) !== 'IHDR') return undefined;
  const info: ImageInfo = {
    format: 'png',
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
    text: [],
    metadata: [],
  };
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 'tEXt' || type === 'iTXt') info.text.push(data.toString('utf8'));
    if (type === 'eXIf') info.metadata.push('EXIF');
    if (type === 'iTXt' && data.toString('latin1', 0, 20).startsWith('XML:com.adobe.xmp')) {
      info.metadata.push('XMP');
    }
    if (type === 'IEND') break;
    offset += 12 + length;
  }
  return info;
}

function readWebp(bytes: Buffer): ImageInfo | undefined {
  if (bytes.length < 30) return undefined;
  if (bytes.toString('latin1', 0, 4) !== 'RIFF' || bytes.toString('latin1', 8, 12) !== 'WEBP') {
    return undefined;
  }
  const info: ImageInfo = { format: 'webp', width: 0, height: 0, text: [], metadata: [] };
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const type = bytes.toString('latin1', offset, offset + 4);
    const length = bytes.readUInt32LE(offset + 4);
    const data = offset + 8;
    if (type === 'VP8X' && info.width === 0) {
      info.width = bytes.readUIntLE(data + 4, 3) + 1;
      info.height = bytes.readUIntLE(data + 7, 3) + 1;
    } else if (type === 'VP8 ' && info.width === 0) {
      info.width = bytes.readUInt16LE(data + 6) & 0x3fff;
      info.height = bytes.readUInt16LE(data + 8) & 0x3fff;
    } else if (type === 'VP8L' && info.width === 0) {
      const bits = bytes.readUInt32LE(data + 1);
      info.width = (bits & 0x3fff) + 1;
      info.height = ((bits >> 14) & 0x3fff) + 1;
    } else if (type === 'EXIF') {
      info.metadata.push('EXIF');
    } else if (type === 'XMP ') {
      info.metadata.push('XMP');
    }
    offset = data + length + (length % 2);
  }
  return info.width > 0 && info.height > 0 ? info : undefined;
}

/** Parses a PNG or WebP header. Undefined when the bytes are neither. */
export function readImage(bytes: Buffer): ImageInfo | undefined {
  try {
    return readPng(bytes) ?? readWebp(bytes);
  } catch {
    return undefined;
  }
}

/**
 * A screenshot of a real Space is busy: text, cards, colour. A flat or nearly
 * empty image compresses to almost nothing. Below this many bytes per pixel a
 * file is treated as a blank or placeholder image.
 */
export const MIN_BYTES_PER_PIXEL = 0.004;

export function looksBlank(bytes: Buffer, info: ImageInfo): boolean {
  return bytes.length / (info.width * info.height) < MIN_BYTES_PER_PIXEL;
}
