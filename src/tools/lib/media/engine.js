// Audio and video conversion in the browser. Mediabunny reads and writes the containers and hands the
// pictures and sound to the browser's own codecs (WebCodecs), so nothing is uploaded. It also works under
// Node for the formats that need no codec (WAV), which is how the tests run.
import { t } from '../../../core/i18n.js';
import { ToolError, makeFile } from '../../../core/values.js';

export const MAX_MEDIA_BYTES = 2 * 1024 * 1024 * 1024;

/** Output containers. `audio` containers hold sound only. */
export const FORMATS = {
  mp4: { ext: 'mp4', name: 'MP4', mime: 'video/mp4', cls: 'Mp4OutputFormat' },
  webm: { ext: 'webm', name: 'WebM', mime: 'video/webm', cls: 'WebMOutputFormat' },
  mov: { ext: 'mov', name: 'MOV', mime: 'video/quicktime', cls: 'MovOutputFormat' },
  mkv: { ext: 'mkv', name: 'MKV', mime: 'video/x-matroska', cls: 'MkvOutputFormat' },
  m4a: { ext: 'm4a', name: 'M4A (AAC)', mime: 'audio/mp4', cls: 'Mp4OutputFormat', audio: true },
  mp3: { ext: 'mp3', name: 'MP3', mime: 'audio/mpeg', cls: 'Mp3OutputFormat', audio: true, encoder: 'mp3' },
  wav: { ext: 'wav', name: 'WAV', mime: 'audio/wav', cls: 'WavOutputFormat', audio: true },
  ogg: { ext: 'ogg', name: 'Ogg (Opus)', mime: 'audio/ogg', cls: 'OggOutputFormat', audio: true },
  flac: { ext: 'flac', name: 'FLAC', mime: 'audio/flac', cls: 'FlacOutputFormat', audio: true, encoder: 'flac' },
};

/** The container a file name suggests, for "same as the input". */
export function formatOfName(name) {
  const ext = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  const map = { mp4: 'mp4', m4v: 'mp4', m4a: 'm4a', aac: 'm4a', mov: 'mov', webm: 'webm', mkv: 'mkv', mka: 'mkv', mp3: 'mp3', wav: 'wav', wave: 'wav', ogg: 'ogg', oga: 'ogg', opus: 'ogg', flac: 'flac' };
  return map[ext] || null;
}

export const baseName = (name) => String(name || 'media').replace(/\.[^./\\]+$/, '') || 'media';

let library = null;
const registered = new Set();

async function lib() {
  library ||= await import('mediabunny');
  return library;
}

// Browsers rarely encode MP3, and some lack AAC. These small encoders fill the gap only when needed.
async function addEncoders(mb, format) {
  const spec = FORMATS[format];
  const need = [];
  if (spec.encoder) need.push(spec.encoder);
  if (['mp4', 'mov', 'mkv', 'm4a'].includes(format)) need.push('aac');
  for (const kind of need) {
    if (registered.has(kind)) continue;
    if (kind === 'aac' && (await mb.canEncodeAudio('aac'))) continue;
    if (kind === 'mp3') (await import('@mediabunny/mp3-encoder')).registerMp3Encoder();
    else if (kind === 'flac') (await import('@mediabunny/flac-encoder')).registerFlacEncoder();
    else if (kind === 'aac') (await import('@mediabunny/aac-encoder')).registerAacEncoder();
    registered.add(kind);
  }
}

async function openInput(mb, file) {
  if (!file?.bytes?.length) throw new ToolError(t('That file is empty.'));
  if (file.bytes.length > MAX_MEDIA_BYTES) throw new ToolError(t('That file is too large for the browser to work on.'));
  const input = new mb.Input({ source: new mb.BufferSource(file.bytes), formats: mb.ALL_FORMATS });
  let readable = false;
  try { readable = await input.canRead(); } catch { /* reported below */ }
  if (!readable) {
    input.dispose();
    throw new ToolError(t('Blade cannot read this as audio or video. Try MP4, MOV, WebM, MKV, MP3, WAV, Ogg, FLAC or AAC.'));
  }
  return input;
}

const REASONS = {
  undecodable_source_codec: (d) => t('This browser cannot play the {codec} in this file, so it cannot convert it.', { codec: d.codec || '?' }),
  no_encodable_target_codec: () => t('This browser cannot create that kind of audio or video. Try another output format, or another browser.'),
  max_track_count_exceeded: () => t('That format cannot hold all of the tracks in this file.'),
  unknown_source_codec: () => t('Blade does not recognise the codec in this file.'),
};

/**
 * Converts one file. `spec`: { format, trim: {start, end}, video: false | {height, fps, quality, copy},
 * audio: false | {bitrate, sampleRate, channels}, onlyAudio }. Returns a file.
 */
export async function convertMedia(file, spec, ctx = {}) {
  const mb = await lib();
  const target = FORMATS[spec.format];
  if (!target) throw new ToolError(t('Unknown output format.'));
  const input = await openInput(mb, file);
  try {
    await addEncoders(mb, spec.format);
    const output = new mb.Output({ format: new mb[target.cls](), target: new mb.BufferTarget() });
    const video = target.audio || spec.video === false ? { discard: true } : {
      ...(spec.video?.height ? { height: spec.video.height } : {}),
      ...(spec.video?.fps ? { frameRate: spec.video.fps } : {}),
      ...(spec.video?.quality ? { quality: new mb.Quality(spec.video.quality) } : {}),
      ...(spec.video?.transcode ? { forceTranscode: true } : {}),
    };
    const audio = spec.audio === false ? { discard: true } : {
      ...(spec.audio?.bitrate ? { quality: new mb.Quality({ bitrate: spec.audio.bitrate * 1000 }) } : {}),
      ...(spec.audio?.sampleRate ? { sampleRate: spec.audio.sampleRate } : {}),
      ...(spec.audio?.channels ? { numberOfChannels: spec.audio.channels } : {}),
    };
    const trim = {};
    if (spec.trim?.start > 0) trim.start = spec.trim.start;
    if (spec.trim?.end > 0) trim.end = spec.trim.end;
    if (trim.start !== undefined && trim.end !== undefined && trim.end <= trim.start) throw new ToolError(t('The end must be after the start.'));
    const conversion = await mb.Conversion.init({ input, output, video, audio, trim, });
    // A track that was left out because the person asked, or because the format holds only one, is fine.
    // A track the browser cannot decode or encode is not: the result would silently lack it.
    const lost = conversion.discardedTracks.filter((d) => !['discarded_by_user', 'max_track_count_reached', 'max_track_count_of_type_reached'].includes(d.reason));
    const why = lost.map((d) => (REASONS[d.reason] ? REASONS[d.reason](d) : null)).find(Boolean);
    if (why) throw new ToolError(why);
    if (!conversion.isValid || !conversion.utilizedTracks.length) throw new ToolError(t('There is nothing in this file to put into a {format} file.', { format: target.name }));
    conversion.onProgress = (p) => ctx.progress?.(Math.min(0.99, p));
    const abort = () => { conversion.cancel(); };
    ctx.signal?.addEventListener('abort', abort, { once: true });
    try {
      await conversion.execute();
    } catch (error) {
      if (ctx.signal?.aborted || error?.name === 'ConversionCanceledError') throw new ToolError(t('Cancelled.'));
      throw new ToolError(t('The conversion failed: {reason}', { reason: error?.message || String(error) }));
    } finally {
      ctx.signal?.removeEventListener('abort', abort);
    }
    const bytes = new Uint8Array(output.target.buffer);
    if (!bytes.length) throw new ToolError(t('The conversion produced an empty file.'));
    return makeFile(`${baseName(file.name)}.${target.ext}`, bytes, target.mime);
  } finally {
    input.dispose();
  }
}

const rate = (n) => (n ? `${Math.round(n / 1000)} kbps` : '');
const clock = (s) => {
  const total = Math.max(0, s);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = (total % 60).toFixed(total < 60 ? 2 : 0).padStart(total < 60 ? 5 : 2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};

/** Facts about a file: container, length, tracks and tags. */
export async function mediaInfo(file) {
  const mb = await lib();
  const input = await openInput(mb, file);
  try {
    const format = await input.getFormat();
    const duration = await input.computeDuration();
    const lines = [`${t('Format')}: ${format.name}`, `${t('Duration')}: ${clock(duration)}`];
    const tracks = await input.getTracks();
    for (const track of tracks) {
      const codec = (await track.getCodec()) || '?';
      const bitrate = rate(await track.getBitrate().catch(() => null));
      if (track.isVideoTrack()) {
        const stats = await track.computePacketStats(100).catch(() => null);
        const fps = stats?.averagePacketRate ? ` · ${Math.round(stats.averagePacketRate * 100) / 100} fps` : '';
        lines.push(`${t('Video')}: ${codec} · ${await track.getDisplayWidth()}×${await track.getDisplayHeight()}${fps}${bitrate ? ` · ${bitrate}` : ''}`);
      } else if (track.isAudioTrack()) {
        lines.push(`${t('Audio')}: ${codec} · ${await track.getSampleRate()} Hz · ${await track.getNumberOfChannels()} ${t('channels')}${bitrate ? ` · ${bitrate}` : ''}`);
      } else lines.push(`${t('Other track')}: ${codec}`);
    }
    const tags = await input.getMetadataTags().catch(() => ({}));
    const shown = ['title', 'artist', 'album', 'albumArtist', 'genre', 'comment'].filter((k) => tags[k]);
    if (shown.length) lines.push('', ...shown.map((k) => `${k}: ${String(tags[k]).slice(0, 200)}`));
    if (tags.date instanceof Date && !Number.isNaN(+tags.date)) lines.push(`date: ${tags.date.toISOString().slice(0, 10)}`);
    return lines.join('\n');
  } finally {
    input.dispose();
  }
}

/** The audio codec of the first audio track, to choose a container that can hold it unchanged. */
export async function audioCodecOf(file) {
  const mb = await lib();
  const input = await openInput(mb, file);
  try {
    return (await (await input.getPrimaryAudioTrack())?.getCodec()) || null;
  } finally {
    input.dispose();
  }
}

/** Parses 90, 1:30 or 1:02:03.5 as seconds; empty means "not set". */
export function parseTime(text) {
  const s = String(text ?? '').trim();
  if (!s) return 0;
  if (!/^\d+(\.\d+)?(:\d{1,2}(\.\d+)?){0,2}$/.test(s)) throw new ToolError(t('Write times as seconds (90) or minutes and seconds (1:30).'));
  return s.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
}
