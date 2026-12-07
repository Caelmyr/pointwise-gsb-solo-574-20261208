// Exact PNG decoder for the independent browser display station.
//
// Why not drawImage() + getImageData(): the canvas backing store is
// premultiplied 8-bit; reading a straight-alpha PNG back through it rounds
// the premultiply/unpremultiply round trip and can shift channels by one
// (observed: straight R 207 with alpha 231 comes back as 208). The station's
// identity check and byte-alpha display math must use the received RGBA8
// bytes exactly, so IDAT is inflated with the platform DecompressionStream
// and PNG scanline filters are reversed here in JavaScript.

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

async function inflateZlib(data) {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function decodePNGBytes(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  for (let i = 0; i < 8; i += 1) {
    if (bytes[i] !== SIGNATURE[i]) throw new Error('Not a PNG file.');
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idat = [];
  while (offset + 8 <= bytes.length) {
    const length = (bytes[offset] << 24 | bytes[offset + 1] << 16 | bytes[offset + 2] << 8 | bytes[offset + 3]) >>> 0;
    const tag = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
    const dataStart = offset + 8;
    const data = bytes.subarray(dataStart, dataStart + length);
    if (tag === 'IHDR') {
      width = (data[0] << 24 | data[1] << 16 | data[2] << 8 | data[3]) >>> 0;
      height = (data[4] << 24 | data[5] << 16 | data[6] << 8 | data[7]) >>> 0;
      bitDepth = data[8];
      colorType = data[9];
      if (bitDepth !== 8) throw new Error(`Only 8-bit PNGs are supported (got bit depth ${bitDepth}).`);
      if (colorType !== 6 && colorType !== 2) throw new Error(`Only RGB/RGBA PNGs are supported (color type ${colorType}).`);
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
  const raw = await inflateZlib(concatBytes(idat));
  const pixels = new Uint8Array(height * stride);
  let source = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[source++];
    const rowStart = y * stride;
    const previousStart = (y - 1) * stride;
    for (let x = 0; x < stride; x += 1) {
      const current = raw[source++];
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
  return { width, height, channels, colorType, data: pixels };
}

function concatBytes(parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) { merged.set(part, offset); offset += part.length; }
  return merged;
}
