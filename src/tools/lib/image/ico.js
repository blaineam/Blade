// An ICO file holding PNG images, which every current browser and Windows accepts. DOM-free.
export function buildIco(entries) {
  const header = 6 + entries.length * 16;
  const out = new Uint8Array(entries.reduce((n, e) => n + e.png.length, header));
  const view = new DataView(out.buffer);
  view.setUint16(2, 1, true);
  view.setUint16(4, entries.length, true);
  let offset = header;
  entries.forEach(({ size, png }, i) => {
    const at = 6 + i * 16;
    out[at] = out[at + 1] = size >= 256 ? 0 : size; // 0 means 256
    view.setUint16(at + 4, 1, true);
    view.setUint16(at + 6, 32, true);
    view.setUint32(at + 8, png.length, true);
    view.setUint32(at + 12, offset, true);
    out.set(png, offset);
    offset += png.length;
  });
  return out;
}
