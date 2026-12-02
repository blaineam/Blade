// Binary data formats: MessagePack, CBOR, BSON and Parquet, to and from JSON (and Parquet to CSV).
import { t } from '../../../core/i18n.js';
import { ToolError, makeFile } from '../../../core/values.js';
import { check, baseName, decodeText } from './util.js';

const bad = (what) => new ToolError(t('This does not look like a valid {what} file.', { what }));

// JSON cannot hold bytes, big numbers or dates, so they are written as readable text.
const plain = (v) => {
  if (typeof v === 'bigint') return Number.isSafeInteger(Number(v)) ? Number(v) : v.toString();
  if (v instanceof Date) return v.toISOString();
  if (v instanceof Uint8Array) return { $bytes: btoa(String.fromCharCode(...v.subarray(0, 1 << 20))) };
  if (Array.isArray(v)) return v.map(plain);
  if (v instanceof Map) return Object.fromEntries([...v].map(([k, x]) => [String(k), plain(x)]));
  if (v && typeof v === 'object') {
    if (typeof v.toHexString === 'function') return v.toHexString();
    if (v._bsontype === 'Long' || v._bsontype === 'Decimal128' || v._bsontype === 'Double') return v.toString();
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  }
  return v;
};
const pretty = (v) => `${JSON.stringify(plain(v), null, 2)}\n`;
const readJson = (file) => { check(file); try { return JSON.parse(decodeText(file.bytes)); } catch { throw bad('JSON'); } };

export const msgpackToJson = async (file) => {
  check(file);
  const { decode } = await import('@msgpack/msgpack');
  let value;
  try { value = decode(file.bytes); } catch { throw bad('MessagePack'); }
  return makeFile(`${baseName(file.name)}.json`, pretty(value), 'application/json');
};
export const jsonToMsgpack = async (file) => {
  const { encode } = await import('@msgpack/msgpack');
  return makeFile(`${baseName(file.name)}.msgpack`, encode(readJson(file)), 'application/msgpack');
};
export const cborToJson = async (file) => {
  check(file);
  const { decode } = await import('cbor-x');
  let value;
  try { value = decode(file.bytes); } catch { throw bad('CBOR'); }
  return makeFile(`${baseName(file.name)}.json`, pretty(value), 'application/json');
};
export const jsonToCbor = async (file) => {
  const { encode } = await import('cbor-x');
  return makeFile(`${baseName(file.name)}.cbor`, new Uint8Array(encode(readJson(file))), 'application/cbor');
};
export const bsonToJson = async (file) => {
  check(file);
  const { deserialize } = await import('bson');
  let value;
  try { value = deserialize(file.bytes, { promoteLongs: false, promoteBuffers: true }); } catch { throw bad('BSON'); }
  return makeFile(`${baseName(file.name)}.json`, pretty(value), 'application/json');
};
export const jsonToBson = async (file) => {
  const { serialize } = await import('bson');
  const value = readJson(file);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ToolError(t('BSON holds one document, so the JSON must be an object.'));
  return makeFile(`${baseName(file.name)}.bson`, new Uint8Array(serialize(value)), 'application/bson');
};

async function parquetRows(file) {
  check(file);
  const { parquetReadObjects } = await import('hyparquet');
  const { compressors } = await import('hyparquet-compressors');
  const buffer = file.bytes.buffer.slice(file.bytes.byteOffset, file.bytes.byteOffset + file.bytes.byteLength);
  let rows;
  try { rows = await parquetReadObjects({ file: buffer, compressors }); } catch { throw bad('Parquet'); }
  if (rows.length > 1_000_000) throw new ToolError(t('This table has too many rows to convert here.'));
  return rows;
}
export const parquetToJson = async (file) => makeFile(`${baseName(file.name)}.json`, pretty(await parquetRows(file)), 'application/json');
export const parquetToCsv = async (file) => {
  const rows = await parquetRows(file);
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cell = (v) => {
    const p = plain(v);
    let s = p === null || p === undefined ? '' : typeof p === 'object' ? JSON.stringify(p) : String(p);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return makeFile(`${baseName(file.name)}.csv`, `${[keys.map(cell).join(','), ...rows.map((r) => keys.map((k) => cell(r[k])).join(','))].join('\r\n')}\r\n`, 'text/csv');
};
