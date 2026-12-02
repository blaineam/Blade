// Subtitles and lyrics: SRT, WebVTT, ASS/SSA, SBV, LRC and TTML, through a list of cues.
import { t } from '../../../core/i18n.js';
import { ToolError, makeFile } from '../../../core/values.js';
import { check, baseName, decodeText, escapeHtml } from './util.js';

const bad = (what) => new ToolError(t('This does not look like a valid {what} file.', { what }));
const pad = (n, w = 2) => String(Math.floor(n)).padStart(w, '0');
const clock = (s, comma = true, hours = true) => {
  const ms = Math.round(s * 1000);
  const h = Math.floor(ms / 3600000);
  return `${hours ? `${pad(h)}:` : ''}${pad((ms / 60000) % 60)}:${pad((ms / 1000) % 60)}${comma ? ',' : '.'}${pad(ms % 1000, 3)}`;
};
// ASS counts hundredths of a second: H:MM:SS.cc
const assClock = (s) => { const cs = Math.round(s * 100); return `${Math.floor(cs / 360000)}:${pad((cs / 6000) % 60)}:${pad((cs / 100) % 60)}.${pad(cs % 100)}`; };
const secs = (h, m, s, f = '0') => Number(h || 0) * 3600 + Number(m) * 60 + Number(s) + Number(`0.${f}`);

const cleanTags = (s) => s.replace(/\{[^}]*\}/g, '').replace(/<[^>]+>/g, '').replace(/\\N/g, '\n').replace(/\\n/g, '\n').trim();

const READERS = {
  srt(text) {
    return text.replace(/\r/g, '').split(/\n{2,}/).flatMap((block) => {
      const lines = block.split('\n');
      const i = lines.findIndex((l) => /-->/.test(l));
      if (i < 0) return [];
      const m = /(\d+):(\d+):(\d+)[,.](\d+)\s*-->\s*(\d+):(\d+):(\d+)[,.](\d+)/.exec(lines[i]);
      return m ? [{ start: secs(m[1], m[2], m[3], m[4]), end: secs(m[5], m[6], m[7], m[8]), text: cleanTags(lines.slice(i + 1).join('\n')) }] : [];
    });
  },
  vtt(text) { return READERS.srt(text.replace(/^WEBVTT.*\n/, '').replace(/(^|\n)(\d+):(\d\d)[.,](\d+)\s*-->\s*(\d+):(\d\d)[.,](\d+)/g, '$100:$2:$3,$4 --> 00:$5:$6,$7')); },
  ass(text) {
    const lines = text.replace(/\r/g, '').split('\n');
    const format = lines.find((l) => /^Format:.*Start/i.test(l))?.replace(/^Format:\s*/i, '').split(',').map((s) => s.trim().toLowerCase());
    if (!format) return [];
    const s = format.indexOf('start');
    const e = format.indexOf('end');
    const x = format.indexOf('text');
    return lines.filter((l) => /^Dialogue:/i.test(l)).flatMap((l) => {
      const parts = l.replace(/^Dialogue:\s*/i, '').split(',');
      const [a, b] = [parts[s], parts[e]].map((v) => /(\d+):(\d+):(\d+)[.](\d+)/.exec(v));
      if (!a || !b) return [];
      return [{ start: secs(a[1], a[2], a[3], a[4]), end: secs(b[1], b[2], b[3], b[4]), text: cleanTags(parts.slice(x).join(',')) }];
    });
  },
  sbv(text) {
    return text.replace(/\r/g, '').split(/\n{2,}/).flatMap((block) => {
      const lines = block.split('\n');
      const m = /(\d+):(\d+):(\d+)\.(\d+),(\d+):(\d+):(\d+)\.(\d+)/.exec(lines[0] || '');
      return m ? [{ start: secs(m[1], m[2], m[3], m[4]), end: secs(m[5], m[6], m[7], m[8]), text: cleanTags(lines.slice(1).join('\n')) }] : [];
    });
  },
  lrc(text) {
    const stamps = [];
    for (const line of text.replace(/\r/g, '').split('\n')) {
      const times = [...line.matchAll(/\[(\d+):(\d+)(?:[.:](\d+))?\]/g)];
      const words = line.replace(/\[[^\]]*\]/g, '').trim();
      for (const m of times) stamps.push({ start: Number(m[1]) * 60 + Number(m[2]) + Number(`0.${m[3] || 0}`), text: words });
    }
    stamps.sort((a, b) => a.start - b.start);
    return stamps.map((c, i) => ({ ...c, end: stamps[i + 1]?.start ?? c.start + 4 })).filter((c) => c.text);
  },
  ttml(text) {
    const time = (v) => { const m = /(\d+):(\d+):(\d+)(?:[.,](\d+))?/.exec(v || ''); return m ? secs(m[1], m[2], m[3], m[4]) : Number.parseFloat(v) || 0; };
    return [...text.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/g)].map((m) => ({
      start: time(/begin="([^"]*)"/.exec(m[1])?.[1]), end: time(/end="([^"]*)"/.exec(m[1])?.[1]),
      text: cleanTags(m[2].replace(/<br\s*\/?>/g, '\n')).replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'),
    })).filter((c) => c.text);
  },
};

const WRITERS = {
  srt: (cues) => `${cues.map((c, i) => `${i + 1}\n${clock(c.start)} --> ${clock(c.end)}\n${c.text}\n`).join('\n')}`,
  vtt: (cues) => `WEBVTT\n\n${cues.map((c) => `${clock(c.start, false)} --> ${clock(c.end, false)}\n${c.text}\n`).join('\n')}`,
  sbv: (cues) => cues.map((c) => `${clock(c.start, false).replace(/^0?(\d+):/, '$1:')},${clock(c.end, false).replace(/^0?(\d+):/, '$1:')}\n${c.text}\n`).join('\n'),
  lrc: (cues) => `${cues.map((c) => `[${pad(c.start / 60)}:${(c.start % 60).toFixed(2).padStart(5, '0')}]${c.text.replace(/\n/g, ' ')}`).join('\n')}\n`,
  txt: (cues) => `${cues.map((c) => c.text).join('\n')}\n`,
  ass: (cues) => `[Script Info]\nScriptType: v4.00+\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Arial,24,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,10,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n${cues.map((c) => `Dialogue: 0,${assClock(c.start)},${assClock(c.end)},Default,,0,0,0,,${c.text.replace(/\n/g, '\\N')}`).join('\n')}\n`,
  ttml: (cues) => `<?xml version="1.0" encoding="UTF-8"?>\n<tt xmlns="http://www.w3.org/ns/ttml"><body><div>\n${cues.map((c) => `<p begin="${clock(c.start, false)}" end="${clock(c.end, false)}">${escapeHtml(c.text).replace(/\n/g, '<br/>')}</p>`).join('\n')}\n</div></body></tt>\n`,
};
const MIME = { srt: 'application/x-subrip', vtt: 'text/vtt', sbv: 'text/plain', lrc: 'text/plain', txt: 'text/plain', ass: 'text/plain', ttml: 'application/ttml+xml' };

export const subtitleTo = (from, to) => async (file, o = {}) => {
  check(file);
  const cues = READERS[from](decodeText(file.bytes));
  if (!cues.length) throw bad(from.toUpperCase());
  const shift = Number(o.shift) || 0;
  const moved = cues.map((c) => ({ ...c, start: Math.max(0, c.start + shift), end: Math.max(0, c.end + shift) }));
  return makeFile(`${baseName(file.name)}.${to}`, WRITERS[to](moved), MIME[to]);
};
export const SUBTITLE_FORMATS = Object.keys(READERS);
export const SUBTITLE_TARGETS = Object.keys(WRITERS);
