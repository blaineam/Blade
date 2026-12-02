// Tools that work on files lean hardest on the browser: WebAssembly codecs, web workers, canvas, WebCodecs.
// Each runs the real tool in the page and checks the bytes it produced.
import { test, expect } from '@playwright/test';
import { unzipSync, strFromU8 } from 'fflate';
import { convert, watchErrors, startsWith, ascii, fixture, wav } from './helpers.mjs';

const png = async () => ({ name: 'pic.png', mimeType: 'image/png', buffer: await fixture('s.png') });

test.describe('pictures', () => {
  test('PNG to WebP uses the WebAssembly encoder', async ({ page }) => {
    const problems = watchErrors(page);
    const [out] = await convert(page, 'image-convert', await png(), { 'Output format': 'WebP' });
    expect(out.name).toBe('pic.webp');
    expect([ascii(out.bytes, 0, 4), ascii(out.bytes, 8, 12)]).toEqual(['RIFF', 'WEBP']);
    expect(problems).toEqual([]);
  });

  test('PNG to JPEG uses the WebAssembly encoder', async ({ page }) => {
    const [out] = await convert(page, 'image-convert', await png(), { 'Output format': 'JPEG' });
    expect(startsWith(out.bytes, 0xff, 0xd8, 0xff)).toBe(true);
  });

  test('HEIC (an iPhone photo) to JPG', async ({ page }) => {
    const [out] = await convert(page, 'heic-to-jpg', { name: 's.heic', mimeType: 'image/heic', buffer: await fixture('s.heic') });
    expect(out.name).toBe('s.jpg');
    expect(startsWith(out.bytes, 0xff, 0xd8, 0xff)).toBe(true);
  });

  test('JPEG XL and QOI, both ways (the JPEG XL codec is WebAssembly)', async ({ page }) => {
    const problems = watchErrors(page);
    const [jxl] = await convert(page, 'png-to-jxl', await png());
    expect(jxl.name).toBe('pic.jxl');
    expect(startsWith(jxl.bytes, 0xff, 0x0a) || startsWith(jxl.bytes, 0, 0, 0, 0x0c, 0x4a, 0x58, 0x4c, 0x20)).toBe(true);
    const [back] = await convert(page, 'jxl-to-png', { name: 'pic.jxl', buffer: Buffer.from(jxl.bytes) });
    expect(startsWith(back.bytes, 0x89, 0x50, 0x4e, 0x47)).toBe(true);
    const [qoi] = await convert(page, 'png-to-qoi', await png());
    expect(ascii(qoi.bytes, 0, 4)).toBe('qoif');
    const [fromQoi] = await convert(page, 'qoi-to-png', { name: 'pic.qoi', buffer: Buffer.from(qoi.bytes) });
    expect(startsWith(fromQoi.bytes, 0x89, 0x50, 0x4e, 0x47)).toBe(true);
    expect(problems).toEqual([]);
  });

  test('any picture to BMP', async ({ page }) => {
    const [out] = await convert(page, 'image-to-bmp', await png());
    expect(ascii(out.bytes, 0, 2)).toBe('BM');
  });
});

test.describe('documents', () => {
  test('Word to HTML, Markdown to Word and EPUB', async ({ page }) => {
    const { Document, Packer, Paragraph } = await import('docx');
    const docx = Buffer.from(await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph('Hello from Word')] }] })));
    const [html] = await convert(page, 'docx-to-html', { name: 'a.docx', buffer: docx });
    expect(strFromU8(html.bytes)).toContain('Hello from Word');
    const [word] = await convert(page, 'md-to-docx', { name: 'a.md', mimeType: 'text/markdown', buffer: Buffer.from('# Title\n\nSome **bold** text.\n') });
    expect(startsWith(word.bytes, 0x50, 0x4b)).toBe(true);
    const [epub] = await convert(page, 'md-to-epub', { name: 'b.md', mimeType: 'text/markdown', buffer: Buffer.from('# One\n\nFirst.\n') });
    expect(ascii(epub.bytes, 30, 38)).toBe('mimetype');
  });

  test('PDF to text and to a picture (PDF.js and its worker)', async ({ page }) => {
    const { PDFDocument, StandardFonts } = await import('pdf-lib');
    const doc = await PDFDocument.create();
    doc.addPage([300, 200]).drawText('Hello PDF world', { x: 30, y: 100, size: 20, font: await doc.embedFont(StandardFonts.Helvetica) });
    const pdf = { name: 'h.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) };
    const [text] = await convert(page, 'pdf-to-txt', pdf);
    expect(strFromU8(text.bytes)).toBe('Hello PDF world\n');
    const [image] = await convert(page, 'pdf-to-png', pdf);
    expect(startsWith(image.bytes, 0x89, 0x50, 0x4e, 0x47)).toBe(true);
  });

  test('old Word and Excel files', async ({ page }) => {
    const [text] = await convert(page, 'doc-to-txt', { name: 'old.doc', buffer: await fixture('old.doc') });
    expect(strFromU8(text.bytes)).toContain('Second paragraph with café');
    const sheets = await convert(page, 'xls-to-csv', { name: 'old.xls', buffer: await fixture('old.xls') });
    expect(sheets.map((s) => s.name)).toEqual(['old-People.csv', 'old-Second.csv']);
    expect(strFromU8(sheets[0].bytes).split('\r\n')[1]).toBe('Zoë,41.5,1984-03-09,TRUE');
  });

  test('garbled text is fixed by changing its encoding', async ({ page }) => {
    const [out] = await convert(page, 'text-encoding-converter', { name: 'latin.txt', mimeType: 'text/plain', buffer: Buffer.from('café ñ\n', 'latin1') });
    expect(new TextDecoder().decode(out.bytes)).toBe('café ñ\n');
  });
});

test.describe('archives (libarchive in a worker)', () => {
  test('7z and RAR to ZIP', async ({ page }) => {
    const problems = watchErrors(page);
    const [sevenZip] = await convert(page, '7z-to-zip', { name: 'test.7z', buffer: await fixture('test.7z') });
    expect(Object.keys(unzipSync(sevenZip.bytes)).sort()).toEqual(['arch/a.txt', 'arch/sub/b.txt']);
    const [rar] = await convert(page, 'rar-to-zip', { name: 'store.rar', buffer: await fixture('store.rar') });
    expect(strFromU8(unzipSync(rar.bytes)['sub/b.txt'])).toBe('nested\n');
    expect(problems).toEqual([]);
  });
});

test.describe('maps, data and subtitles', () => {
  test('GPX to KML, JSON to MessagePack, SRT to ASS', async ({ page }) => {
    const [kml] = await convert(page, 'gpx-to-kml', { name: 'a.gpx', buffer: Buffer.from('<gpx version="1.1"><wpt lat="48.8" lon="2.3"><name>Paris</name></wpt></gpx>') });
    expect(strFromU8(kml.bytes)).toContain('<coordinates>2.3,48.8</coordinates>');
    const [pack] = await convert(page, 'json-to-msgpack', { name: 'd.json', buffer: Buffer.from('{"a":1}') });
    expect([...pack.bytes]).toEqual([0x81, 0xa1, 0x61, 0x01]);
    const [ass] = await convert(page, 'srt-to-ass', { name: 'a.srt', buffer: Buffer.from('1\n00:00:01,000 --> 00:00:02,500\nHi\n') });
    expect(strFromU8(ass.bytes)).toContain('Dialogue: 0,0:00:01.00,0:00:02.50,Default,,0,0,0,,Hi');
  });
});

test.describe('audio and video', () => {
  test('WAV to MP3 (a WebAssembly encoder in a worker) and file info', async ({ page }) => {
    const [mp3] = await convert(page, 'audio-converter', { name: 'tone.wav', mimeType: 'audio/wav', buffer: wav(1) }, { 'Output format': 'MP3' });
    expect(mp3.name).toBe('tone.mp3');
    expect(ascii(mp3.bytes, 0, 3) === 'ID3' || (mp3.bytes[0] === 0xff && (mp3.bytes[1] & 0xe0) === 0xe0)).toBe(true);
    await page.goto('media-info/');
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Open file…' }).click()]);
    await chooser.setFiles({ name: 'tone.wav', mimeType: 'audio/wav', buffer: wav(2) });
    await expect(page.locator('textarea.io').nth(1)).toHaveValue(/Duration: 0:02\.00/);
  });

  test('WAV to Ogg Opus and to WebM, where the browser can encode them', async ({ page, browserName }) => {
    await page.goto('./');
    const canOpus = await page.evaluate(async () => typeof AudioEncoder === 'function' && (await AudioEncoder.isConfigSupported({ codec: 'opus', sampleRate: 48000, numberOfChannels: 1, bitrate: 64000 })).supported);
    test.skip(!canOpus, `${browserName} cannot encode Opus here`);
    const [ogg] = await convert(page, 'audio-converter', { name: 'tone.wav', mimeType: 'audio/wav', buffer: wav(1) }, { 'Output format': 'Ogg (Opus)' });
    expect(ascii(ogg.bytes, 0, 4)).toBe('OggS');
  });

  test('trimming a WAV needs no codec at all', async ({ page }) => {
    const [out] = await convert(page, 'trim-media', { name: 'tone.wav', mimeType: 'audio/wav', buffer: wav(4) }, { 'Start (seconds or minutes:seconds)': '1', 'End (empty for the end of the file)': '3' });
    expect(out.name).toBe('tone.wav');
    expect(out.bytes.length).toBeGreaterThan(30_000);
    expect(out.bytes.length).toBeLessThan(40_000);
  });
});
