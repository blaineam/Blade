// SubRip (.srt) and WebVTT (.vtt) subtitles. A cue is {start, end, settings, lines}; times in ms.
import { t } from '../../../core/i18n.js';
import { ToolError, removeAll } from '../../../core/values.js';

const TIMING = /^\s*(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})\s*-->\s*(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})(.*)$/;
const toMs = (h, m, s, f) => ((Number(h || 0) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number(f.padEnd(3, '0'));

export function parseSubtitles(text) {
  const lines = String(text || '').replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').split('\n');
  const cues = [];
  for (let i = 0; i < lines.length; i++) {
    const m = TIMING.exec(lines[i]);
    if (!m) continue;
    const body = [];
    while (i + 1 < lines.length && lines[i + 1].trim() !== '' && !TIMING.test(lines[i + 1])) body.push(lines[++i]);
    cues.push({ start: toMs(m[1], m[2], m[3], m[4]), end: toMs(m[5], m[6], m[7], m[8]), settings: m[9].trim(), lines: body });
  }
  if (!cues.length) throw new ToolError(t('No subtitles were found. Paste an SRT or WebVTT file.'));
  return cues;
}

const clock = (ms, separator) => {
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3_600_000))}:${p(Math.floor(ms / 60_000) % 60)}:${p(Math.floor(ms / 1000) % 60)}${separator}${p(ms % 1000, 3)}`;
};

// SRT players understand only simple styling; WebVTT voice and class tags would show as text.
const forSrt = (line) => removeAll(line, /<(?!\/?[ibu]>)[^>]*>/g).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
export const plainText = (line) => forSrt(line.replace(/\{\\[^}]*\}/g, '')).replace(/<\/?[ibu]>/g, '');

export const writeSrt = (cues) => `${cues.map((c, i) => `${i + 1}\n${clock(c.start, ',')} --> ${clock(c.end, ',')}\n${c.lines.map(forSrt).join('\n')}`).join('\n\n')}\n`;
export const writeVtt = (cues) => `WEBVTT\n\n${cues.map((c) => `${clock(c.start, '.')} --> ${clock(c.end, '.')}${c.settings && /^[\w:%,.\s-]+$/.test(c.settings) && c.settings.includes(':') ? ` ${c.settings}` : ''}\n${c.lines.map((l) => l.split('-->').join('--&gt;')).join('\n')}`).join('\n\n')}\n`;

/** Moves and stretches every cue. Cues that would end before zero are dropped. */
export const retime = (cues, { seconds = 0, speed = 1 } = {}) => cues
  .map((c) => ({ ...c, start: Math.max(0, Math.round(c.start * speed + seconds * 1000)), end: Math.round(c.end * speed + seconds * 1000) }))
  .filter((c) => c.end > 0);

export function transcript(cues, { paragraphs = false } = {}) {
  const out = [];
  for (const cue of cues) {
    for (const line of cue.lines) {
      const text = plainText(line).trim();
      // Rolling captions repeat the previous line.
      if (text && text !== out.at(-1)) out.push(text);
    }
  }
  return out.join(paragraphs ? ' ' : '\n');
}
