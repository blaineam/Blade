// Map data: GPX, KML, GeoJSON and CSV of points, read with a small XML reader (no DOM needed).
import { t } from '../../../core/i18n.js';
import { ToolError, makeFile } from '../../../core/values.js';
import { check, baseName, decodeText, escapeHtml } from './util.js';

const bad = (what) => new ToolError(t('This does not look like a valid {what} file.', { what }));
const arr = (v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

async function xml(file, what) {
  check(file);
  const { XMLParser } = await import('fast-xml-parser');
  try { return new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', processEntities: true }).parse(decodeText(file.bytes)); } catch { throw bad(what); }
}

const pt = (p) => [Number(p['@lon']), Number(p['@lat']), ...(p.ele !== undefined && p.ele !== '' ? [Number(p.ele)] : [])];

export async function gpxToGeoJson(file) {
  const doc = await xml(file, 'GPX');
  const gpx = doc.gpx;
  if (!gpx) throw bad('GPX');
  const features = [];
  for (const w of arr(gpx.wpt)) features.push({ type: 'Feature', properties: { name: w.name ?? null, desc: w.desc ?? null }, geometry: { type: 'Point', coordinates: pt(w) } });
  for (const r of arr(gpx.rte)) features.push({ type: 'Feature', properties: { name: r.name ?? null, kind: 'route' }, geometry: { type: 'LineString', coordinates: arr(r.rtept).map(pt) } });
  for (const trk of arr(gpx.trk)) {
    const lines = arr(trk.trkseg).map((s) => arr(s.trkpt).map(pt)).filter((l) => l.length);
    if (lines.length) features.push({ type: 'Feature', properties: { name: trk.name ?? null, kind: 'track' }, geometry: lines.length === 1 ? { type: 'LineString', coordinates: lines[0] } : { type: 'MultiLineString', coordinates: lines } });
  }
  if (!features.length) throw new ToolError(t('There is nothing in this file to convert.'));
  return makeFile(`${baseName(file.name)}.geojson`, `${JSON.stringify({ type: 'FeatureCollection', features }, null, 2)}\n`, 'application/geo+json');
}

const kmlCoords = (s) => String(s).trim().split(/\s+/).filter(Boolean).map((c) => c.split(',').map(Number));
export async function kmlToGeoJson(file) {
  const doc = await xml(file, 'KML');
  const features = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    for (const p of arr(node.Placemark)) {
      const props = { name: p.name ?? null, description: p.description ?? null };
      const geoms = [];
      const geom = (g) => {
        if (g.Point) arr(g.Point).forEach((x) => geoms.push({ type: 'Point', coordinates: kmlCoords(x.coordinates)[0] }));
        if (g.LineString) arr(g.LineString).forEach((x) => geoms.push({ type: 'LineString', coordinates: kmlCoords(x.coordinates) }));
        if (g.Polygon) arr(g.Polygon).forEach((x) => geoms.push({ type: 'Polygon', coordinates: [kmlCoords(x.outerBoundaryIs?.LinearRing?.coordinates), ...arr(x.innerBoundaryIs).map((i) => kmlCoords(i.LinearRing?.coordinates))].filter((r) => r.length) }));
        if (g.MultiGeometry) arr(g.MultiGeometry).forEach(geom);
      };
      geom(p);
      if (geoms.length) features.push({ type: 'Feature', properties: props, geometry: geoms.length === 1 ? geoms[0] : { type: 'GeometryCollection', geometries: geoms } });
    }
    for (const key of ['Document', 'Folder']) arr(node[key]).forEach(walk);
  };
  const kml = doc.kml;
  if (!kml) throw bad('KML');
  walk(kml);
  if (!features.length) throw new ToolError(t('There is nothing in this file to convert.'));
  return makeFile(`${baseName(file.name)}.geojson`, `${JSON.stringify({ type: 'FeatureCollection', features }, null, 2)}\n`, 'application/geo+json');
}

function readGeoJson(file) {
  check(file);
  let data;
  try { data = JSON.parse(decodeText(file.bytes)); } catch { throw bad('GeoJSON'); }
  const features = data.type === 'FeatureCollection' ? data.features : data.type === 'Feature' ? [data] : data.type ? [{ type: 'Feature', properties: {}, geometry: data }] : null;
  if (!Array.isArray(features)) throw bad('GeoJSON');
  return features.filter((f) => f?.geometry);
}

const flatten = (g) => (g.type === 'GeometryCollection' ? g.geometries.flatMap(flatten) : [g]);
const coordText = (c) => `${c[0]},${c[1]}${c[2] !== undefined ? `,${c[2]}` : ''}`;

export async function geoJsonToKml(file) {
  const features = readGeoJson(file);
  const body = features.map((f) => `<Placemark><name>${escapeHtml(f.properties?.name ?? '')}</name>${flatten(f.geometry).map((g) => {
    if (g.type === 'Point') return `<Point><coordinates>${coordText(g.coordinates)}</coordinates></Point>`;
    if (g.type === 'LineString') return `<LineString><coordinates>${g.coordinates.map(coordText).join(' ')}</coordinates></LineString>`;
    if (g.type === 'MultiLineString') return g.coordinates.map((l) => `<LineString><coordinates>${l.map(coordText).join(' ')}</coordinates></LineString>`).join('');
    if (g.type === 'Polygon') return `<Polygon><outerBoundaryIs><LinearRing><coordinates>${g.coordinates[0].map(coordText).join(' ')}</coordinates></LinearRing></outerBoundaryIs></Polygon>`;
    if (g.type === 'MultiPoint') return g.coordinates.map((c) => `<Point><coordinates>${coordText(c)}</coordinates></Point>`).join('');
    if (g.type === 'MultiPolygon') return g.coordinates.map((p) => `<Polygon><outerBoundaryIs><LinearRing><coordinates>${p[0].map(coordText).join(' ')}</coordinates></LinearRing></outerBoundaryIs></Polygon>`).join('');
    return '';
  }).join('')}</Placemark>`).join('\n');
  return makeFile(`${baseName(file.name)}.kml`, `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document>\n${body}\n</Document></kml>\n`, 'application/vnd.google-earth.kml+xml');
}

export async function geoJsonToGpx(file) {
  const features = readGeoJson(file);
  const pts = (cs, tag) => cs.map((c) => `<${tag} lat="${c[1]}" lon="${c[0]}">${c[2] !== undefined ? `<ele>${c[2]}</ele>` : ''}</${tag}>`).join('');
  const out = [];
  for (const f of features) {
    const name = f.properties?.name ? `<name>${escapeHtml(f.properties.name)}</name>` : '';
    for (const g of flatten(f.geometry)) {
      if (g.type === 'Point') out.push(`<wpt lat="${g.coordinates[1]}" lon="${g.coordinates[0]}">${name}</wpt>`);
      else if (g.type === 'MultiPoint') g.coordinates.forEach((c) => out.push(`<wpt lat="${c[1]}" lon="${c[0]}">${name}</wpt>`));
      else if (g.type === 'LineString') out.push(`<trk>${name}<trkseg>${pts(g.coordinates, 'trkpt')}</trkseg></trk>`);
      else if (g.type === 'MultiLineString') out.push(`<trk>${name}${g.coordinates.map((l) => `<trkseg>${pts(l, 'trkpt')}</trkseg>`).join('')}</trk>`);
      else if (g.type === 'Polygon') out.push(`<trk>${name}<trkseg>${pts(g.coordinates[0], 'trkpt')}</trkseg></trk>`);
    }
  }
  if (!out.length) throw new ToolError(t('There is nothing in this file to convert.'));
  return makeFile(`${baseName(file.name)}.gpx`, `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Blade" xmlns="http://www.topografix.com/GPX/1/1">\n${out.join('\n')}\n</gpx>\n`, 'application/gpx+xml');
}

export async function gpxToKml(file) { return geoJsonToKml(await gpxToGeoJson(file)); }
export async function kmlToGpx(file) { return geoJsonToGpx(await kmlToGeoJson(file)); }

export async function geoJsonToCsv(file) {
  const features = readGeoJson(file).filter((f) => f.geometry.type === 'Point');
  if (!features.length) throw new ToolError(t('Only point features can be written as a table. This file has none.'));
  const keys = [...new Set(features.flatMap((f) => Object.keys(f.properties || {})))];
  const cell = (v) => { let s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const rows = [['latitude', 'longitude', ...keys], ...features.map((f) => [f.geometry.coordinates[1], f.geometry.coordinates[0], ...keys.map((k) => f.properties?.[k])])];
  return makeFile(`${baseName(file.name)}.csv`, `${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`, 'text/csv');
}

export async function csvToGeoJson(file) {
  check(file);
  const Papa = (await import('papaparse')).default;
  const parsed = Papa.parse(decodeText(file.bytes), { header: true, skipEmptyLines: true, dynamicTyping: true });
  const fields = parsed.meta.fields || [];
  const find = (...names) => fields.find((f) => names.includes(f.trim().toLowerCase()));
  const lat = find('lat', 'latitude', 'y');
  const lon = find('lon', 'lng', 'long', 'longitude', 'x');
  if (!lat || !lon) throw new ToolError(t('The table needs a latitude column (lat) and a longitude column (lon).'));
  const features = parsed.data.filter((r) => Number.isFinite(r[lat]) && Number.isFinite(r[lon])).map((r) => ({
    type: 'Feature', properties: Object.fromEntries(Object.entries(r).filter(([k]) => k !== lat && k !== lon)), geometry: { type: 'Point', coordinates: [r[lon], r[lat]] },
  }));
  if (!features.length) throw new ToolError(t('No rows had a valid latitude and longitude.'));
  return makeFile(`${baseName(file.name)}.geojson`, `${JSON.stringify({ type: 'FeatureCollection', features }, null, 2)}\n`, 'application/geo+json');
}
