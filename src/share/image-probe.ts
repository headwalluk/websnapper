export const IMAGE_KINDS = ['jpeg', 'png', 'gif', 'webp', 'avif', 'svg', 'heic', 'bmp', 'ico', 'tiff'] as const;
export type ImageKind = (typeof IMAGE_KINDS)[number];

/** The MIME type each format is properly served as. */
export const IMAGE_MIME_TYPES: Record<ImageKind, string> = {
  jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml',
  heic: 'image/heic', bmp: 'image/bmp', ico: 'image/x-icon', tiff: 'image/tiff',
};

export interface ImageProbe {
  /** Judged from the bytes, never the extension or Content-Type; null when unrecognised. */
  format: ImageKind | null;
  /** Pixel size, or null when the format has none (SVG) or the header bytes ran out. */
  width: number | null;
  height: number | null;
  /** True for a GIF or WebP with more than one frame. */
  animated: boolean;
}

/** How many leading bytes probeImage needs to see in practice; JPEG metadata can push SOF this far. */
export const PROBE_BYTES = 256 * 1024;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_WIDTH_OFFSET = 16;
const PNG_HEIGHT_OFFSET = 20;
const GIF_WIDTH_OFFSET = 6;
const GIF_HEIGHT_OFFSET = 8;
const JPEG_SOI = [0xff, 0xd8, 0xff];
const JPEG_MARKER_PREFIX = 0xff;
/** SOF0..SOF15 carry the frame size; C4 (DHT), C8 (JPG) and CC (DAC) share the range but don't. */
const JPEG_SOF_FIRST = 0xc0;
const JPEG_SOF_LAST = 0xcf;
const JPEG_NOT_SOF = new Set([0xc4, 0xc8, 0xcc]);
/** Markers with no length field: TEM, RST0..RST7, SOI. */
const JPEG_STANDALONE = new Set([0x01, 0xd0, 0xd1, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8]);
const JPEG_EOI_OR_SOS = new Set([0xd9, 0xda]);
const JPEG_SOF_HEIGHT_OFFSET = 5;
const JPEG_SOF_WIDTH_OFFSET = 7;
const RIFF_HEADER_BYTES = 12;
const WEBP_CHUNK_DATA_OFFSET = 20;
const VP8_WIDTH_OFFSET = 26;
const VP8_HEIGHT_OFFSET = 28;
const VP8_SIZE_MASK = 0x3fff;
const VP8L_SIGNATURE = 0x2f;
const VP8L_BITS_OFFSET = 21;
const VP8L_SIZE_BITS = 14;
const VP8X_FLAGS_OFFSET = 20;
const VP8X_ANIMATION_FLAG = 0x02;
const VP8X_WIDTH_OFFSET = 24;
const VP8X_HEIGHT_OFFSET = 27;
const FTYP_BRAND_OFFSET = 8;
const FTYP_BOX_SIZE_BYTES = 4;
const ISPE_SIZE_OFFSET = 8;
const UINT24_BYTES = 3;
const BMP_WIDTH_OFFSET = 18;
const BMP_HEIGHT_OFFSET = 22;
const ICO_FIRST_ENTRY_OFFSET = 6;
const ICO_FULL_SIZE_PX = 256;
const SVG_SNIFF_BYTES = 4096;
const AVIF_BRANDS = new Set(['avif', 'avis']);
const HEIC_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1']);
const SVG_ROOT_PATTERN = /^(?:\ufeff)?\s*(?:<\?xml[^>]*>\s*|<!--[\s\S]*?-->\s*|<!doctype[^>]*>\s*)*<svg[\s>]/i;

/** Whether the bytes start with the given signature. */
function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  return signature.every((value, index) => bytes[offset + index] === value);
}

/** Reads ASCII text from a byte range. */
function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, end));
}

/** Whether the range [offset, offset + length) is inside the buffer. */
function has(bytes: Uint8Array, offset: number, length: number): boolean {
  return offset + length <= bytes.byteLength;
}

/** Reads a little-endian 24-bit unsigned integer. */
function uint24le(view: DataView, offset: number): number {
  return view.getUint16(offset, true) + (view.getUint8(offset + 2) << 16);
}

/** Size probe for a format with fixed offsets; null fields when the header is short. */
function sized(format: ImageKind, readable: boolean, read: () => [number, number], animated = false): ImageProbe {
  const [width, height] = readable ? read() : [null, null];
  return { format, width, height, animated };
}

/** Walks JPEG segments to the first SOFn marker and reads the frame size. */
function probeJpeg(bytes: Uint8Array, view: DataView): ImageProbe {
  let position = 2;
  let size: [number, number] | null = null;
  while (size === null && has(bytes, position, 2)) {
    if (bytes[position] !== JPEG_MARKER_PREFIX) {
      break;
    }
    const marker = bytes[position + 1] ?? 0;
    if (marker === JPEG_MARKER_PREFIX) {
      // Fill byte before a marker.
      position += 1;
    } else if (JPEG_STANDALONE.has(marker)) {
      position += 2;
    } else if (JPEG_EOI_OR_SOS.has(marker) || !has(bytes, position + 2, 2)) {
      break;
    } else {
      const isSof = marker >= JPEG_SOF_FIRST && marker <= JPEG_SOF_LAST && !JPEG_NOT_SOF.has(marker);
      if (isSof && has(bytes, position + JPEG_SOF_WIDTH_OFFSET, 2)) {
        size = [view.getUint16(position + JPEG_SOF_WIDTH_OFFSET), view.getUint16(position + JPEG_SOF_HEIGHT_OFFSET)];
      }
      position += 2 + view.getUint16(position + 2);
    }
  }
  return { format: 'jpeg', width: size?.[0] ?? null, height: size?.[1] ?? null, animated: false };
}

/** Reads a WebP's size from its first chunk: VP8 (lossy), VP8L (lossless) or VP8X (extended). */
function probeWebp(bytes: Uint8Array, view: DataView): ImageProbe {
  const chunk = ascii(bytes, RIFF_HEADER_BYTES, RIFF_HEADER_BYTES + 4);
  let probe: ImageProbe = { format: 'webp', width: null, height: null, animated: false };
  if (chunk === 'VP8 ') {
    probe = sized('webp', has(bytes, VP8_HEIGHT_OFFSET, 2), () => [
      view.getUint16(VP8_WIDTH_OFFSET, true) & VP8_SIZE_MASK,
      view.getUint16(VP8_HEIGHT_OFFSET, true) & VP8_SIZE_MASK,
    ]);
  } else if (chunk === 'VP8L' && bytes[WEBP_CHUNK_DATA_OFFSET] === VP8L_SIGNATURE) {
    probe = sized('webp', has(bytes, VP8L_BITS_OFFSET, 4), () => {
      const bits = view.getUint32(VP8L_BITS_OFFSET, true);
      const sizeMask = (1 << VP8L_SIZE_BITS) - 1;
      return [(bits & sizeMask) + 1, ((bits >>> VP8L_SIZE_BITS) & sizeMask) + 1];
    });
  } else if (chunk === 'VP8X') {
    const animated = ((bytes[VP8X_FLAGS_OFFSET] ?? 0) & VP8X_ANIMATION_FLAG) !== 0;
    probe = sized('webp', has(bytes, VP8X_HEIGHT_OFFSET, UINT24_BYTES), () => [
      uint24le(view, VP8X_WIDTH_OFFSET) + 1,
      uint24le(view, VP8X_HEIGHT_OFFSET) + 1,
    ], animated);
  } else {
    // An unknown first chunk: still WebP, size unknown.
  }
  return probe;
}

/** Reads an AVIF's size from its largest 'ispe' (image spatial extents) box. */
function probeAvif(bytes: Uint8Array, view: DataView): ImageProbe {
  let best: [number, number] | null = null;
  let searchFrom = 0;
  const haystack = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let found = haystack.indexOf('ispe', searchFrom, 'latin1');
  while (found !== -1 && has(bytes, found + ISPE_SIZE_OFFSET, 4 + 4)) {
    const width = view.getUint32(found + ISPE_SIZE_OFFSET);
    const height = view.getUint32(found + ISPE_SIZE_OFFSET + 4);
    if (best === null || width * height > best[0] * best[1]) {
      best = [width, height];
    }
    searchFrom = found + 4;
    found = haystack.indexOf('ispe', searchFrom, 'latin1');
  }
  return { format: 'avif', width: best?.[0] ?? null, height: best?.[1] ?? null, animated: false };
}

/** Reads the brands of an ISO-BMFF 'ftyp' box: the major brand and the compatible ones. */
function ftypBrands(bytes: Uint8Array, view: DataView): string[] {
  const boxSize = Math.min(view.getUint32(0), bytes.byteLength);
  const brands = [ascii(bytes, FTYP_BRAND_OFFSET, FTYP_BRAND_OFFSET + 4)];
  for (let offset = FTYP_BRAND_OFFSET + 4 + 4; offset + 4 <= boxSize; offset += 4) {
    brands.push(ascii(bytes, offset, offset + 4));
  }
  return brands;
}

/** Whether a GIF has more than one frame: it carries the NETSCAPE looping extension. */
function gifIsAnimated(bytes: Uint8Array): boolean {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).includes('NETSCAPE2.0', 0, 'latin1');
}

/** Reads an ICO directory size byte, where zero means 256 pixels. */
function icoDimension(value: number | undefined): number {
  return value === undefined || value === 0 ? ICO_FULL_SIZE_PX : value;
}

/** Identifies an image from its leading bytes and reads its pixel size where the header gives it. */
export function probeImage(bytes: Uint8Array): ImageProbe {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const unknown: ImageProbe = { format: null, width: null, height: null, animated: false };
  let probe = unknown;
  if (startsWith(bytes, PNG_SIGNATURE)) {
    probe = sized('png', has(bytes, PNG_HEIGHT_OFFSET, 4), () => [view.getUint32(PNG_WIDTH_OFFSET), view.getUint32(PNG_HEIGHT_OFFSET)]);
  } else if (ascii(bytes, 0, 6) === 'GIF87a' || ascii(bytes, 0, 6) === 'GIF89a') {
    probe = sized('gif', has(bytes, GIF_HEIGHT_OFFSET, 2), () => [
      view.getUint16(GIF_WIDTH_OFFSET, true), view.getUint16(GIF_HEIGHT_OFFSET, true),
    ], gifIsAnimated(bytes));
  } else if (startsWith(bytes, JPEG_SOI)) {
    probe = probeJpeg(bytes, view);
  } else if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, FTYP_BRAND_OFFSET, FTYP_BRAND_OFFSET + 4) === 'WEBP') {
    probe = probeWebp(bytes, view);
  } else if (has(bytes, 0, FTYP_BRAND_OFFSET + 4) && ascii(bytes, FTYP_BOX_SIZE_BYTES, FTYP_BOX_SIZE_BYTES + 4) === 'ftyp') {
    const brands = ftypBrands(bytes, view);
    if (brands.some((brand) => AVIF_BRANDS.has(brand))) {
      probe = probeAvif(bytes, view);
    } else if (brands.some((brand) => HEIC_BRANDS.has(brand))) {
      probe = { ...unknown, format: 'heic' };
    } else {
      // Another ISO-BMFF file (MP4, for example): not an image format we report.
    }
  } else if (ascii(bytes, 0, 2) === 'BM') {
    probe = sized('bmp', has(bytes, BMP_HEIGHT_OFFSET, 4), () => [view.getInt32(BMP_WIDTH_OFFSET, true), Math.abs(view.getInt32(BMP_HEIGHT_OFFSET, true))]);
  } else if (startsWith(bytes, [0x00, 0x00, 0x01, 0x00])) {
    probe = sized('ico', has(bytes, ICO_FIRST_ENTRY_OFFSET, 2), () => [
      icoDimension(bytes[ICO_FIRST_ENTRY_OFFSET]), icoDimension(bytes[ICO_FIRST_ENTRY_OFFSET + 1]),
    ]);
  } else if (ascii(bytes, 0, 4) === 'II*\u0000' || ascii(bytes, 0, 4) === 'MM\u0000*') {
    probe = { ...unknown, format: 'tiff' };
  } else if (SVG_ROOT_PATTERN.test(new TextDecoder().decode(bytes.subarray(0, SVG_SNIFF_BYTES)))) {
    probe = { ...unknown, format: 'svg' };
  } else {
    // Not an image format we recognise.
  }
  return probe;
}
