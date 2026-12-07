// Minimal dependency-free PNG decoder for the 8-bit RGBA/RGB frames this
// project produces (and for reading the delivered artifact PNGs in Node
// verification scripts and tests). The browser station decodes via the
// platform image decoder instead.
import { inflateSync } from 'node:zlib';

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export function decodePNG(input) {
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (bytes.subarray(0, 8).equals(SIGNATURE) === false) throw new Error('Not a PNG file.');
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idat = [];
  while (offset < bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const tag = bytes.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const data = bytes.subarray(dataStart, dataStart + length);
    if (tag === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      if (bitDepth !== 8) throw new Error(`Only 8-bit PNGs are supported (got ${bitDepth}).`);
      if (![2, 6].includes(colorType)) throw new Error(`Only RGB/RGBA PNGs are supported (color type ${colorType}).`);
    } else if (tag === 'IDAT') {
      idat.push(data);
    } else if (tag === 'IEND') {
      break;
    }
    offset = dataStart + length + 4; // skip CRC
  }
  if (!width || !height || idat.length === 0) throw new Error('PNG is missing IHDR/IDAT.');
  const channels = colorType === 6 ? 4 : 3;
  const stride = width * channels;
  const raw = inflateSync(Buffer.concat(idat));
  const pixels = Buffer.alloc(height * stride);
  let source = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[source++];
    const line = raw.subarray(source, source + stride);
    source += stride;
    const rowStart = y * stride;
    const previousStart = (y - 1) * stride;
    for (let x = 0; x < stride; x += 1) {
      const current = line[x];
      const left = x >= channels ? pixels[rowStart + x - channels] : 0;
      const above = y > 0 ? pixels[previousStart + x] : 0;
      const upperLeft = y > 0 && x >= channels ? pixels[previousStart + x - channels] : 0;
      let value;
      switch (filter) {
        case 0: value = current; break;
        case 1: value = current + left; break;
        case 2: value = current + above; break;
        case 3: value = current + ((left + above) >> 1); break;
        case 4: value = current + paeth(left, above, upperLeft); break;
        default: throw new Error(`Unsupported PNG filter ${filter}.`);
      }
      pixels[rowStart + x] = value & 255;
    }
  }
  return { width, height, channels, colorType, data: Uint8Array.from(pixels) };
}

export function pixelRGBA(decoded, x, y) {
  const channels = decoded.channels;
  const start = (y * decoded.width + x) * channels;
  if (channels === 4) return [decoded.data[start], decoded.data[start + 1], decoded.data[start + 2], decoded.data[start + 3]];
  return [decoded.data[start], decoded.data[start + 1], decoded.data[start + 2], 255];
}
