// 3D models: STL (text and binary), OBJ and PLY, as triangle meshes. Welding identical vertices keeps OBJ
// and PLY files small. Colors, textures and materials are not kept.
import { t } from '../../../core/i18n.js';
import { ToolError, makeFile } from '../../../core/values.js';
import { check, baseName, decodeText } from './util.js';

const MAX_TRIANGLES = 5_000_000;
const bad = (what) => new ToolError(t('This does not look like a valid {what} file.', { what }));

function parseStl(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const triangles = bytes.length >= 84 ? view.getUint32(80, true) : -1;
  if (triangles >= 0 && 84 + triangles * 50 === bytes.length) {
    if (triangles > MAX_TRIANGLES) throw new ToolError(t('This model has too many triangles.'));
    const out = new Float32Array(triangles * 9);
    for (let i = 0; i < triangles; i++) for (let k = 0; k < 9; k++) out[i * 9 + k] = view.getFloat32(84 + i * 50 + 12 + k * 4, true);
    return out;
  }
  const text = decodeText(bytes);
  if (!/^\s*solid/i.test(text)) throw bad('STL');
  const nums = [...text.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/gi)].flatMap((m) => [Number(m[1]), Number(m[2]), Number(m[3])]);
  if (!nums.length || nums.length % 9 || nums.some(Number.isNaN)) throw bad('STL');
  return Float32Array.from(nums);
}

function parseObj(bytes) {
  const v = [];
  const tri = [];
  for (const line of decodeText(bytes).split(/\r?\n/)) {
    const p = line.trim().split(/\s+/);
    if (p[0] === 'v') v.push([Number(p[1]), Number(p[2]), Number(p[3])]);
    else if (p[0] === 'f') {
      const idx = p.slice(1).map((s) => { const n = parseInt(s, 10); return n < 0 ? v.length + n : n - 1; });
      for (let i = 1; i + 1 < idx.length; i++) tri.push(idx[0], idx[i], idx[i + 1]);
    }
  }
  if (!tri.length) throw bad('OBJ');
  if (tri.length / 3 > MAX_TRIANGLES) throw new ToolError(t('This model has too many triangles.'));
  const out = new Float32Array(tri.length * 3);
  tri.forEach((index, i) => { const p = v[index]; if (!p) throw bad('OBJ'); out.set(p, i * 3); });
  return out;
}

function parsePly(bytes) {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 4096)));
  const end = head.indexOf('end_header');
  if (!head.startsWith('ply') || end < 0) throw bad('PLY');
  const header = head.slice(0, end);
  if (!/format ascii/.test(header)) throw new ToolError(t('Only text (ASCII) PLY files can be read.'));
  const nv = Number(/element vertex (\d+)/.exec(header)?.[1]);
  const nf = Number(/element face (\d+)/.exec(header)?.[1]);
  const props = [...header.slice(header.indexOf('element vertex')).split('element face')[0].matchAll(/property \w+ (\w+)/g)].map((m) => m[1]);
  const lines = new TextDecoder('latin1').decode(bytes).slice(head.indexOf('end_header') + 'end_header'.length).trim().split(/\r?\n/);
  const xi = props.indexOf('x');
  const v = lines.slice(0, nv).map((l) => { const p = l.trim().split(/\s+/).map(Number); return [p[xi], p[xi + 1], p[xi + 2]]; });
  const tri = [];
  for (const l of lines.slice(nv, nv + nf)) {
    const p = l.trim().split(/\s+/).map(Number);
    for (let i = 2; i < p[0]; i++) tri.push(p[1], p[i], p[i + 1]);
  }
  if (!tri.length) throw bad('PLY');
  const out = new Float32Array(tri.length * 3);
  tri.forEach((index, i) => { const p = v[index]; if (!p) throw bad('PLY'); out.set(p, i * 3); });
  return out;
}

const PARSERS = { stl: parseStl, obj: parseObj, ply: parsePly };

const weld = (tris) => {
  const index = new Map();
  const vertices = [];
  const faces = [];
  for (let i = 0; i < tris.length; i += 3) {
    const key = `${tris[i].toFixed(6)} ${tris[i + 1].toFixed(6)} ${tris[i + 2].toFixed(6)}`;
    let at = index.get(key);
    if (at === undefined) { at = vertices.length; index.set(key, at); vertices.push([tris[i], tris[i + 1], tris[i + 2]]); }
    faces.push(at);
  }
  return { vertices, faces };
};
const num = (n) => String(Math.round(n * 1e6) / 1e6);

function writeObj(tris, name) {
  const { vertices, faces } = weld(tris);
  const lines = [`# ${name}`, ...vertices.map((v) => `v ${v.map(num).join(' ')}`)];
  for (let i = 0; i < faces.length; i += 3) lines.push(`f ${faces[i] + 1} ${faces[i + 1] + 1} ${faces[i + 2] + 1}`);
  return new TextEncoder().encode(`${lines.join('\n')}\n`);
}
function writePly(tris) {
  const { vertices, faces } = weld(tris);
  const lines = ['ply', 'format ascii 1.0', `element vertex ${vertices.length}`, 'property float x', 'property float y', 'property float z', `element face ${faces.length / 3}`, 'property list uchar int vertex_indices', 'end_header',
    ...vertices.map((v) => v.map(num).join(' '))];
  for (let i = 0; i < faces.length; i += 3) lines.push(`3 ${faces[i]} ${faces[i + 1]} ${faces[i + 2]}`);
  return new TextEncoder().encode(`${lines.join('\n')}\n`);
}
function writeStl(tris, binary) {
  const count = tris.length / 9;
  const normal = (i) => {
    const [a, b, c] = [0, 3, 6].map((k) => tris.subarray(i * 9 + k, i * 9 + k + 3));
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const len = Math.hypot(...n) || 1;
    return n.map((x) => x / len);
  };
  if (binary) {
    const out = new Uint8Array(84 + count * 50);
    const view = new DataView(out.buffer);
    view.setUint32(80, count, true);
    for (let i = 0; i < count; i++) {
      const base = 84 + i * 50;
      normal(i).forEach((x, k) => view.setFloat32(base + k * 4, x, true));
      for (let k = 0; k < 9; k++) view.setFloat32(base + 12 + k * 4, tris[i * 9 + k], true);
    }
    return out;
  }
  const lines = ['solid model'];
  for (let i = 0; i < count; i++) {
    lines.push(`  facet normal ${normal(i).map(num).join(' ')}`, '    outer loop');
    for (let k = 0; k < 3; k++) lines.push(`      vertex ${[0, 1, 2].map((j) => num(tris[i * 9 + k * 3 + j])).join(' ')}`);
    lines.push('    endloop', '  endfacet');
  }
  lines.push('endsolid model');
  return new TextEncoder().encode(`${lines.join('\n')}\n`);
}

export const modelTo = (from, to) => async (file, o = {}) => {
  check(file);
  const tris = PARSERS[from](file.bytes);
  const name = baseName(file.name);
  if (to === 'obj') return makeFile(`${name}.obj`, writeObj(tris, name), 'model/obj');
  if (to === 'ply') return makeFile(`${name}.ply`, writePly(tris), 'application/octet-stream');
  return makeFile(`${name}.stl`, writeStl(tris, o.binary !== false), 'model/stl');
};
