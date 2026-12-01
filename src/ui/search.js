// Ranked search over tool names (in the current language and English), ids, tags and descriptions.
import { allTools, getCategory } from '../core/registry.js';
import { t } from '../core/i18n.js';

const fold = (s) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();

let index = null;
export function resetIndex() { index = null; }

function build() {
  return allTools().map((tool) => ({
    tool,
    name: fold(`${t(tool.name)} ${tool.name} ${tool.id.replace(/-/g, ' ')}`),
    tags: fold(`${tool.tags.join(' ')} ${(tool.aliases || []).join(' ')} ${getCategory(tool.cat).name} ${t(getCategory(tool.cat).name)}`),
    desc: fold(`${t(tool.desc)} ${tool.desc}`),
  }));
}

export function searchTools(query, limit = 50) {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  index ||= build();
  const phrase = terms.join(' ');
  const scored = [];
  for (const row of index) {
    let score = 0;
    let all = true;
    for (const term of terms) {
      if (row.name.includes(term)) score += new RegExp(`(^| )${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(row.name) ? 12 : 8;
      else if (row.tags.includes(term)) score += 5;
      else if (row.desc.includes(term)) score += 2;
      else { all = false; break; }
    }
    if (!all) continue;
    if (row.name.includes(phrase)) score += 10;
    if (row.tool.id === phrase.replace(/ /g, '-')) score += 50;
    scored.push({ score: score - row.tool.id.length / 100, tool: row.tool });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit).map((s) => s.tool);
}

/** What is this? Suggest tools for something pasted or dropped. Returns tool ids, best first. */
export function suggestFor(value) {
  if (typeof value !== 'string') {
    const file = Array.isArray(value) ? value[0] : value;
    if (!file) return [];
    const { type, name } = file;
    if (type === 'image/gif') return ['gif-optimize', 'image-convert', 'image-resize', 'gif-to-frames', 'gif-speed', 'file-to-base64'];
    if (type === 'image/svg+xml') return ['svg-optimize', 'svg-to-png', 'image-convert', 'file-to-base64'];
    if (type.startsWith('image/')) return ['image-optimize', 'image-convert', 'image-resize', 'image-crop', 'image-metadata', 'favicon-generator', 'image-palette', 'file-to-base64'];
    if (type === 'application/pdf') return ['pdf-merge', 'pdf-split', 'pdf-rotate', 'pdf-info', 'file-hash'];
    if (type.startsWith('video/')) return ['video-to-gif', 'video-frame', 'file-hash'];
    if (/\.har$/i.test(name)) return ['har-analyzer', 'json-format', 'file-hash'];
    if (/\.(zip)$/i.test(name)) return ['zip-extract', 'file-hash'];
    if (/\.(gz|tgz)$/i.test(name)) return ['gunzip', 'file-hash'];
    return ['file-hash', 'file-to-base64', 'zip-create', 'gzip', 'hex-dump'];
  }
  const s = value.trim();
  if (!s) return [];
  const out = [];
  if (/^eyJ[\w-]+\.[\w-]+\.[\w-]*$/.test(s)) out.push('jwt-decode');
  if (/^\{\s*"log"\s*:/.test(s)) out.push('har-analyzer');
  if (/"lighthouseVersion"\s*:/.test(s.slice(0, 5000))) out.push('lighthouse-report');
  if (/^[\[{]/.test(s)) out.push('json-format', 'json-minify', 'json-to-yaml', 'json-to-typescript', 'json-to-csv');
  if (/^<svg[\s>]/i.test(s) || /^<\?xml[\s\S]*<svg/i.test(s)) out.push('svg-optimize', 'svg-to-png');
  else if (/^<(!doctype html|html|div|head|body)/i.test(s)) out.push('html-format', 'html-minify', 'seo-audit', 'accessibility-scan', 'html-validate', 'html-to-markdown');
  else if (/^<\?xml|^<[\w:-]+[\s>]/.test(s)) out.push('xml-format', 'xml-to-json');
  if (/^https?:\/\/\S+$/.test(s)) out.push('url-parse', 'url-decode', 'qr-code', 'utm-builder', 'url-clean');
  if (/%[0-9a-f]{2}/i.test(s)) out.push('url-decode');
  if (/^[A-Za-z0-9+/_-]{8,}={0,2}$/.test(s) && s.length % 4 !== 1) out.push('base64-decode');
  if (/^\d{10}(\d{3})?$/.test(s)) out.push('timestamp-convert');
  if (/^#?[0-9a-f]{6}$|^(rgb|hsl|oklch)a?\(/i.test(s)) out.push('color-converter', 'color-harmony', 'color-shades');
  if (/^\s*(select|insert|update|delete|create|with)\s/i.test(s)) out.push('sql-format');
  if (/^[\w"'-]+:\s/m.test(s) && !/^[\[{<]/.test(s)) out.push('yaml-format', 'yaml-to-json');
  if (s.includes('\n') && /^[^\n]*,[^\n]*\n[^\n]*,/.test(s)) out.push('csv-to-json');
  if (s.includes('\n')) out.push('sort-lines', 'dedupe-lines');
  out.push('base64-encode', 'url-encode', 'text-stats', 'case-convert');
  return [...new Set(out)];
}
