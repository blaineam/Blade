import test from 'node:test';
import assert from 'node:assert/strict';
import { convertMedia, mediaInfo, parseTime, formatOfName, FORMATS } from '../src/tools/lib/media/engine.js';
import tools from '../src/tools/media.js';
import { ToolError } from '../src/core/values.js';

// A WAV file made here, so no binary fixture is needed: `seconds` of a 440 Hz tone, 8 kHz mono, 16 bit.
function wav(seconds, rate = 8000) {
  const n = seconds * rate;
  const bytes = new Uint8Array(44 + n * 2);
  const v = new DataView(bytes.buffer);
  const text = (at, s) => [...s].forEach((c, i) => { bytes[at + i] = c.charCodeAt(0); });
  text(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); text(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  text(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 12000), true);
  return { name: 'tone.wav', type: 'audio/wav', bytes };
}

test('times are read as seconds or minutes and seconds', () => {
  assert.equal(parseTime(''), 0);
  assert.equal(parseTime('90'), 90);
  assert.equal(parseTime('1:30'), 90);
  assert.equal(parseTime('1:02:03.5'), 3723.5);
  assert.throws(() => parseTime('soon'), ToolError);
});

test('output formats and the format a file name suggests', () => {
  assert.equal(formatOfName('Holiday.MOV'), 'mov');
  assert.equal(formatOfName('song.opus'), 'ogg');
  assert.equal(formatOfName('notes.txt'), null);
  for (const [key, f] of Object.entries(FORMATS)) assert.equal(f.ext, key === 'm4a' ? 'm4a' : key);
});

test('a WAV file is read, trimmed and written again, with no codec needed', async () => {
  const input = wav(4);
  const info = await mediaInfo(input);
  assert.match(info, /Duration: 0:04\.00/);
  assert.match(info, /Audio: pcm-s16 · 8000 Hz · 1 /);
  const cut = await convertMedia(input, { format: 'wav', video: false, audio: {}, trim: { start: 1, end: 3 } });
  assert.equal(cut.name, 'tone.wav');
  assert.equal(cut.type, 'audio/wav');
  assert.match(await mediaInfo(cut), /Duration: 0:02\.00/);
  const mono = await convertMedia(input, { format: 'wav', video: false, audio: { sampleRate: 4000, channels: 1 } });
  assert.match(await mediaInfo(mono), / 4000 Hz /);
});

test('files that are not media, and impossible requests, are explained', async () => {
  await assert.rejects(convertMedia({ name: 'a.txt', bytes: new TextEncoder().encode('hello') }, { format: 'wav' }), /cannot read this as audio or video/);
  await assert.rejects(convertMedia({ name: 'a.wav', bytes: new Uint8Array(0) }, { format: 'wav' }), /empty/);
  await assert.rejects(convertMedia(wav(2), { format: 'wav', audio: {}, trim: { start: 2, end: 1 } }), /end must be after the start/);
  await assert.rejects(convertMedia(wav(2), { format: 'nope' }), /Unknown output format/);
});

test('the media tools are declared consistently', () => {
  assert.deepEqual(tools.map((t) => t.id), ['audio-converter', 'video-converter', 'video-compressor', 'trim-media', 'extract-audio', 'remove-audio', 'media-info']);
  for (const tool of tools) {
    assert.equal(tool.cat, 'media');
    assert.equal(tool.in, 'file');
    assert.ok(tool.desc.length < 170, tool.id);
  }
  const info = tools.find((t) => t.id === 'media-info');
  return info.run(wav(1)).then((text) => assert.match(text, /Format: WAVE/));
});

test('a trim tool with a bad time says so before doing any work', async () => {
  const trim = tools.find((t) => t.id === 'trim-media');
  await assert.rejects(trim.run(wav(2), { start: 'later', end: '', format: 'same', precise: false }, {}), /seconds/);
  await assert.rejects(trim.run(wav(2), { start: '2', end: '1', format: 'same', precise: false }, {}), /end must be after the start/);
  const ok = await trim.run(wav(3), { start: '0', end: '1', format: 'same', precise: false }, {});
  assert.match(await mediaInfo(ok), /Duration: 0:01\.0\d/);
});
