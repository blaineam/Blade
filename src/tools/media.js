// Audio and video tools. Mediabunny and the browser's own codecs do the work on your device, so files
// are never uploaded. Which formats can be read or created depends on the browser; the tools say so
// plainly when a file cannot be handled. The engine lives in lib/media/engine.js.
import { msg, t } from '../core/i18n.js';
import { ToolError } from '../core/values.js';
import { FORMATS, formatOfName, parseTime, convertMedia, mediaInfo, audioCodecOf } from './lib/media/engine.js';

const media = (def) => ({ cat: 'media', in: 'file', accept: 'audio/*,video/*,.mkv,.flac,.opus,.m4a,.mov', browser: true, live: false, ...def });

const QUALITY = [['very-low', msg('Smallest file')], ['low', msg('Small file')], ['medium', msg('Balanced')], ['high', msg('High quality')], ['very-high', msg('Highest quality')]];
const HEIGHTS = [['0', msg('Keep the original size')], ['2160', '2160p (4K)'], ['1440', '1440p'], ['1080', '1080p'], ['720', '720p'], ['480', '480p'], ['360', '360p'], ['240', '240p']];
const FPS = [['0', msg('Keep the original')], ['60', '60'], ['30', '30'], ['24', '24'], ['15', '15']];
const BITRATES = ['64', '96', '128', '160', '192', '256', '320'];
const bitrate = (fallback) => ({ id: 'bitrate', type: 'select', label: msg('Audio bitrate (kbps)'), default: fallback, choices: BITRATES, help: msg('Used for MP3, M4A and Ogg. Higher means better sound and a bigger file.') });
const pick = (list) => list.map((k) => [k, FORMATS[k].name]);
const LOSSY = new Set(['mp3', 'm4a', 'ogg']);

const sameFormat = (file, wanted) => {
  if (wanted && wanted !== 'same') return wanted;
  const guess = formatOfName(file.name);
  if (!guess) throw new ToolError(t('Blade cannot tell what kind of file this is. Choose an output format.'));
  return guess;
};

const run = (spec) => async (file, o, ctx) => {
  const out = await convertMedia(file, spec(file, o), ctx);
  ctx.progress?.(1);
  return out;
};

export default [
  media({
    id: 'audio-converter', name: msg('Audio Converter'),
    desc: msg('Convert audio between MP3, M4A, WAV, Ogg and FLAC, or pull the sound out of a video, on your device.'),
    tags: ['mp3', 'wav', 'flac', 'aac', 'ogg', 'opus', 'm4a', 'convert audio', 'sound', 'music'],
    opts: [
      { id: 'format', type: 'select', label: msg('Output format'), default: 'mp3', choices: pick(['mp3', 'm4a', 'wav', 'ogg', 'flac']) },
      bitrate('192'),
      { id: 'sampleRate', type: 'select', label: msg('Sample rate (Hz)'), default: '0', choices: [['0', msg('Keep the original')], '8000', '16000', '22050', '32000', '44100', '48000'] },
      { id: 'channels', type: 'select', label: msg('Channels'), default: '0', choices: [['0', msg('Keep the original')], ['1', msg('Mono')], ['2', msg('Stereo')]] },
    ],
    run: run((file, o) => ({
      format: o.format, video: false,
      audio: { bitrate: LOSSY.has(o.format) ? Number(o.bitrate) : 0, sampleRate: Number(o.sampleRate) || 0, channels: Number(o.channels) || 0 },
    })),
  }),

  media({
    id: 'video-converter', name: msg('Video Converter'),
    desc: msg('Convert video to MP4, WebM, MOV or MKV, and shrink it or change its frame rate, on your device.'),
    tags: ['mp4', 'webm', 'mov', 'mkv', 'h264', 'vp9', 'convert video', 'transcode', 'resize video'],
    opts: [
      { id: 'format', type: 'select', label: msg('Output format'), default: 'mp4', choices: pick(['mp4', 'webm', 'mov', 'mkv']) },
      { id: 'height', type: 'select', label: msg('Largest height'), default: '0', choices: HEIGHTS },
      { id: 'quality', type: 'select', label: msg('Video quality'), default: 'auto', choices: [['auto', msg('Keep the original when possible')], ...QUALITY] },
      { id: 'fps', type: 'select', label: msg('Frames per second'), default: '0', choices: FPS },
      { id: 'audio', type: 'select', label: msg('Sound'), default: 'keep', choices: [['keep', msg('Keep it')], ['remove', msg('Remove it')]] },
      bitrate('128'),
    ],
    run: run((file, o) => ({
      format: o.format,
      video: { height: Number(o.height) || 0, fps: Number(o.fps) || 0, quality: o.quality === 'auto' ? '' : o.quality },
      audio: o.audio === 'remove' ? false : { bitrate: Number(o.bitrate) },
    })),
  }),

  media({
    id: 'video-compressor', name: msg('Video Compressor'),
    desc: msg('Make a video much smaller by lowering its size, quality and frame rate. It is re-encoded on your device, nothing is uploaded.'),
    tags: ['compress video', 'reduce size', 'shrink video', 'smaller video', 'email video'],
    opts: [
      { id: 'format', type: 'select', label: msg('Output format'), default: 'mp4', choices: pick(['mp4', 'webm']) },
      { id: 'height', type: 'select', label: msg('Largest height'), default: '720', choices: HEIGHTS },
      { id: 'quality', type: 'select', label: msg('Video quality'), default: 'low', choices: QUALITY },
      { id: 'fps', type: 'select', label: msg('Frames per second'), default: '30', choices: FPS },
      { id: 'audio', type: 'select', label: msg('Sound'), default: 'keep', choices: [['keep', msg('Keep it')], ['remove', msg('Remove it')]] },
      bitrate('96'),
    ],
    run: run((file, o) => ({
      format: o.format,
      video: { height: Number(o.height) || 0, fps: Number(o.fps) || 0, quality: o.quality, transcode: true },
      audio: o.audio === 'remove' ? false : { bitrate: Number(o.bitrate) },
    })),
  }),

  media({
    id: 'trim-media', name: msg('Trim Audio or Video'),
    desc: msg('Cut a clip out of an audio or video file by start and end time. By default nothing is re-encoded, so it is fast and loses no quality.'),
    tags: ['cut', 'clip', 'crop video', 'cut audio', 'ringtone', 'shorten'],
    opts: [
      { id: 'start', type: 'text', label: msg('Start (seconds or minutes:seconds)'), default: '0', placeholder: '0:10' },
      { id: 'end', type: 'text', label: msg('End (empty for the end of the file)'), default: '', placeholder: '0:40' },
      { id: 'format', type: 'select', label: msg('Output format'), default: 'same', choices: [['same', msg('Same as the input')], ...pick(['mp4', 'webm', 'mov', 'mkv', 'm4a', 'mp3', 'wav', 'ogg', 'flac'])] },
      { id: 'precise', type: 'bool', label: msg('Cut exactly (re-encodes, slower)'), default: false, help: msg('Without this, a video cut may begin a moment early, at the nearest keyframe.') },
    ],
    run: run((file, o) => {
      const start = parseTime(o.start);
      const end = parseTime(o.end);
      if (end && end <= start) throw new ToolError(t('The end must be after the start.'));
      return { format: sameFormat(file, o.format), trim: { start, end }, video: o.precise ? { transcode: true } : {}, audio: {} };
    }),
  }),

  media({
    id: 'extract-audio', name: msg('Extract Audio from Video'),
    desc: msg('Save the sound track of a video as its own audio file. With “Same as the video” the sound is copied untouched.'),
    tags: ['video to mp3', 'video to audio', 'rip audio', 'soundtrack', 'mp4 to mp3'],
    opts: [
      { id: 'format', type: 'select', label: msg('Output format'), default: 'same', choices: [['same', msg('Same as the video')], ...pick(['mp3', 'm4a', 'wav', 'ogg', 'flac'])] },
      bitrate('192'),
    ],
    run: async (file, o, ctx) => {
      let format = o.format;
      if (format === 'same') {
        const codec = await audioCodecOf(file);
        if (!codec) throw new ToolError(t('This file has no sound.'));
        format = codec === 'mp3' ? 'mp3' : codec === 'flac' ? 'flac' : codec === 'opus' || codec === 'vorbis' ? 'ogg' : codec.startsWith('pcm') ? 'wav' : 'm4a';
      }
      const out = await convertMedia(file, { format, video: false, audio: { bitrate: LOSSY.has(format) ? Number(o.bitrate) : 0 } }, ctx);
      ctx.progress?.(1);
      return out;
    },
  }),

  media({
    id: 'remove-audio', name: msg('Remove Sound from Video'),
    desc: msg('Make a silent copy of a video. The picture is copied as it is, so it is quick and loses nothing.'),
    tags: ['mute video', 'silent video', 'strip audio', 'no sound'],
    opts: [{ id: 'format', type: 'select', label: msg('Output format'), default: 'same', choices: [['same', msg('Same as the input')], ...pick(['mp4', 'webm', 'mov', 'mkv'])] }],
    run: run((file, o) => ({ format: sameFormat(file, o.format), video: {}, audio: false })),
  }),

  media({
    id: 'media-info', name: msg('Audio and Video Info'),
    desc: msg('See what is inside an audio or video file: format, length, codecs, size, frame rate, sample rate and tags.'),
    tags: ['mediainfo', 'ffprobe', 'codec', 'duration', 'resolution', 'metadata', 'bitrate'],
    live: true,
    run: async (file) => mediaInfo(file),
  }),
];
