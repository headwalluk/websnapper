const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const VP8L_SIZE_BITS = 14;

/** Concatenates byte arrays and ASCII strings. */
function bytesOf(...parts: (number[] | string | Uint8Array)[]): Uint8Array {
  const arrays = parts.map((part) => (typeof part === 'string' ? new TextEncoder().encode(part) : Uint8Array.from(part)));
  const result = new Uint8Array(arrays.reduce((total, array) => total + array.byteLength, 0));
  let offset = 0;
  for (const array of arrays) {
    result.set(array, offset);
    offset += array.byteLength;
  }
  return result;
}

/** Encodes an unsigned integer as big-endian bytes. */
function bigEndian(value: number, byteCount: number): number[] {
  return Array.from({ length: byteCount }, (unused, index) => (value >>> (8 * (byteCount - 1 - index))) & 0xff);
}

/** Encodes an unsigned integer as little-endian bytes. */
function littleEndian(value: number, byteCount: number): number[] {
  return bigEndian(value, byteCount).reverse();
}

/** Builds a RIFF/WEBP header around one chunk. */
function webp(chunkType: string, chunkData: number[]): Uint8Array {
  return bytesOf('RIFF', littleEndian(4 + 8 + chunkData.length, 4), 'WEBP', chunkType, littleEndian(chunkData.length, 4), chunkData);
}

/** Header-only images of each format, enough for probeImage. */
export const imageBytes = {
  png: (width: number, height: number): Uint8Array => bytesOf(PNG_SIGNATURE, bigEndian(13, 4), 'IHDR', bigEndian(width, 4), bigEndian(height, 4), [8, 6, 0, 0, 0]),
  gif: (width: number, height: number, animated: boolean): Uint8Array => bytesOf(
    'GIF89a', littleEndian(width, 2), littleEndian(height, 2), [0, 0, 0],
    animated ? bytesOf([0x21, 0xff, 0x0b], 'NETSCAPE2.0', [3, 1, 0, 0, 0]) : [],
  ),
  jpeg: (width: number, height: number): Uint8Array => bytesOf(
    [0xff, 0xd8],
    [0xff, 0xe0], bigEndian(16, 2), 'JFIF', [0, 1, 1, 0, 0, 1, 0, 1, 0, 0],
    [0xff, 0xff, 0xc0], bigEndian(17, 2), [8], bigEndian(height, 2), bigEndian(width, 2), [3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1],
  ),
  webpLossy: (width: number, height: number): Uint8Array => webp('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, ...littleEndian(width, 2), ...littleEndian(height, 2)]),
  webpLossless: (width: number, height: number): Uint8Array => webp('VP8L', [0x2f, ...littleEndian((width - 1) | ((height - 1) << VP8L_SIZE_BITS), 4)]),
  webpExtended: (width: number, height: number, animated: boolean): Uint8Array => webp('VP8X', [
    animated ? 0x02 : 0, 0, 0, 0, ...littleEndian(width - 1, 3), ...littleEndian(height - 1, 3),
  ]),
  avif: (width: number, height: number): Uint8Array => bytesOf(
    bigEndian(24, 4), 'ftyp', 'avif', bigEndian(0, 4), 'mif1', 'avif',
    bigEndian(20, 4), 'ispe', bigEndian(0, 4), bigEndian(Math.floor(width / 4), 4), bigEndian(Math.floor(height / 4), 4),
    bigEndian(20, 4), 'ispe', bigEndian(0, 4), bigEndian(width, 4), bigEndian(height, 4),
  ),
  heic: (): Uint8Array => bytesOf(bigEndian(24, 4), 'ftyp', 'heic', bigEndian(0, 4), 'mif1', 'heic'),
  svg: (): Uint8Array => bytesOf('<?xml version="1.0"?>\n<!-- logo -->\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>'),
};
