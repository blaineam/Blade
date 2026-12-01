// The reference pack: the smallest complete examples of the tool contract (docs/TOOL-API.md).
import { t, msg } from '../core/i18n.js';
import { ToolError, makeFile, utf8 } from '../core/values.js';

export function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function base64ToBytes(input) {
  let s = input.replace(/^data:[^,]*,/, '').replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  if (!/^[A-Za-z0-9+/]*$/.test(s) || s.length % 4 === 1) throw new ToolError(t('That is not valid Base64.'));
  s += '='.repeat((4 - (s.length % 4)) % 4);
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

export default [
  {
    id: 'base64-encode', name: msg('Base64 Encode'), cat: 'encode',
    desc: msg('Encode text to Base64, as a whole or each line separately.'),
    tags: ['b64', 'btoa', 'base 64'],
    opts: [
      { id: 'urlsafe', type: 'bool', label: msg('URL-safe alphabet'), default: false },
      { id: 'wrap', type: 'int', label: msg('Wrap at column (0 = off)'), default: 0, min: 0, max: 1000 },
    ],
    run(input, o) {
      let out = bytesToBase64(utf8(input));
      if (o.urlsafe) out = out.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      if (o.wrap) out = out.match(new RegExp(`.{1,${o.wrap}}`, 'g'))?.join('\n') ?? '';
      return out;
    },
    example: { in: 'Hello, Blade!', out: 'SGVsbG8sIEJsYWRlIQ==' },
  },
  {
    id: 'base64-decode', name: msg('Base64 Decode'), cat: 'encode',
    desc: msg('Decode Base64 text, standard or URL-safe, as a whole or each line separately.'),
    tags: ['b64', 'atob', 'base 64'],
    run(input) {
      const bytes = base64ToBytes(input);
      try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        return makeFile('decoded.bin', bytes);
      }
    },
    example: { in: 'SGVsbG8sIEJsYWRlIQ==', out: 'Hello, Blade!' },
  },
  {
    id: 'file-to-base64', name: msg('File to Base64'), cat: 'encode', in: 'file',
    desc: msg('Turn any file into Base64 or a data URI.'),
    tags: ['data url', 'data uri', 'image to base64'],
    opts: [{ id: 'datauri', type: 'bool', label: msg('As a data URI'), default: false }],
    run(file, o) {
      const b64 = bytesToBase64(file.bytes);
      return o.datauri ? `data:${file.type};base64,${b64}` : b64;
    },
    example: { in: 'hi', out: 'aGk=' },
  },
];
