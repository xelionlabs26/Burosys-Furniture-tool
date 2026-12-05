/**
 * A small DXF reader for plan and furniture import. It keeps what `dxf-parser` drops and the import
 * needs: block base points, mirroring by extrusion, MINSERT grids, attributes, layer states and text.
 * Pure TypeScript with no DOM, so it runs in tests and in a worker.
 */
export type Pt = [x: number, y: number];

export interface CadEntity {
  type: 'LINE' | 'POLY' | 'CIRCLE' | 'ARC' | 'ELLIPSE' | 'SPLINE' | 'INSERT' | 'TEXT';
  layer: string;
  /** LINE: two points. POLY: vertices. SPLINE: fit points when present, else control points. */
  pts?: Pt[];
  /** POLY: bulge per vertex (arc segments); closed flag */
  bulge?: number[];
  closed?: boolean;
  /** CIRCLE, ARC, ELLIPSE: centre; TEXT and INSERT: position */
  at?: Pt;
  r?: number;
  /** ARC: degrees. ELLIPSE: parameters in radians */
  a0?: number; a1?: number;
  /** ELLIPSE: end of the major axis relative to the centre, and minor / major */
  major?: Pt; ratio?: number;
  /** SPLINE */
  degree?: number; knots?: number[]; ctrl?: Pt[];
  /** INSERT */
  name?: string; sx?: number; sy?: number; rot?: number; cols?: number; rows?: number; dc?: number; dr?: number;
  attribs?: Record<string, string>;
  /** TEXT and MTEXT, cleaned of formatting; lines are separated by "\n" */
  text?: string;
  /** true when the entity is mirrored by its extrusion direction (0, 0, −1) */
  flip?: boolean;
}

export interface CadBlock { name: string; base: Pt; anonymous: boolean; xref: boolean; entities: CadEntity[] }
export interface CadModel {
  version: string;
  header: Record<string, number | string | Pt>;
  layers: Map<string, { frozen: boolean; off: boolean }>;
  blocks: Map<string, CadBlock>;
  /** model space only */
  entities: CadEntity[];
}

type Pair = [code: number, value: string];

function pairsOf(text: string): Pair[] {
  const out: Pair[] = [], n = text.length;
  let i = 0;
  const line = () => { let j = text.indexOf('\n', i); if (j < 0) j = n; let s = text.slice(i, j); i = j + 1; if (s.endsWith('\r')) s = s.slice(0, -1); return s; };
  while (i < n) {
    const c = parseInt(line(), 10); if (i >= n && Number.isNaN(c)) break;
    const v = line();
    if (!Number.isNaN(c)) out.push([c, v.trim()]);
  }
  return out;
}

/** MTEXT formatting codes removed; paragraph breaks become new lines */
export function cleanText(s: string): string {
  return s
    .replace(/\\P|\^J|\\X/g, '\n')
    .replace(/\\[fFHhCcTtQqWwAaLlOoKkpN][^;\\]*;/g, '')
    .replace(/\\S([^;^#/]*)[\^#/]([^;]*);/g, '$1/$2')
    .replace(/\\~/g, ' ').replace(/\\([\\{}])/g, '$1').replace(/[{}]/g, '')
    .replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').replace(/%%[uUoO]/g, '')
    .split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}

function entityOf(type: string, p: Pair[], follow: Pair[][]): CadEntity | null {
  let layer = '0', paper = false, ez = 1;
  const num = new Map<number, number[]>(), str = new Map<number, string[]>();
  for (const [c, v] of p) {
    if (c === 8) layer = v; else if (c === 67) paper = v.trim() === '1'; else if (c === 230) ez = parseFloat(v);
    if (c >= 1000) continue; // extended data repeats codes such as 10 and 40 with other meanings
    if ((c >= 10 && c <= 59) || (c >= 70 && c <= 79) || (c >= 210 && c <= 239)) { const f = parseFloat(v); let l = num.get(c); if (!l) num.set(c, l = []); l.push(f); }
    else if (c < 10) { let l = str.get(c); if (!l) str.set(c, l = []); l.push(v); }
  }
  if (paper) return null;
  const f = (c: number, d = 0) => { const l = num.get(c); return l && Number.isFinite(l[0]) ? l[0] : d; };
  const all = (c: number) => num.get(c) ?? [];
  const zip = (cx: number, cy: number): Pt[] => { const xs = all(cx), ys = all(cy); return xs.map((x, i) => [x, ys[i] ?? 0] as Pt); };
  const flip = ez < 0;
  switch (type) {
    case 'LINE': return { type: 'LINE', layer, pts: [[f(10), f(20)], [f(11), f(21)]] };
    case 'LWPOLYLINE': {
      // bulges belong to the vertex before them, so walk the pairs in order
      const pts: Pt[] = [], bulge: number[] = [];
      for (const [c, v] of p) { if (c === 10) { pts.push([parseFloat(v), 0]); bulge.push(0); } else if (c === 20 && pts.length) pts[pts.length - 1][1] = parseFloat(v); else if (c === 42 && pts.length) bulge[bulge.length - 1] = parseFloat(v); }
      return pts.length > 1 ? { type: 'POLY', layer, pts, bulge: bulge.some(b => b) ? bulge : undefined, closed: (f(70) & 1) === 1, flip } : null;
    }
    case 'POLYLINE': {
      if (f(70) & (16 | 64)) return null; // meshes
      const pts: Pt[] = [], bulge: number[] = [];
      for (const v of follow) { let x = 0, y = 0, b = 0; for (const [c, s] of v) { if (c === 10) x = parseFloat(s); else if (c === 20) y = parseFloat(s); else if (c === 42) b = parseFloat(s); } pts.push([x, y]); bulge.push(b); }
      return pts.length > 1 ? { type: 'POLY', layer, pts, bulge: bulge.some(b => b) ? bulge : undefined, closed: (f(70) & 1) === 1, flip } : null;
    }
    case 'CIRCLE': return { type: 'CIRCLE', layer, at: [f(10), f(20)], r: f(40), flip };
    case 'ARC': return { type: 'ARC', layer, at: [f(10), f(20)], r: f(40), a0: f(50), a1: f(51, 360), flip };
    case 'ELLIPSE': return { type: 'ELLIPSE', layer, at: [f(10), f(20)], major: [f(11), f(21)], ratio: f(40, 1), a0: f(41), a1: f(42, Math.PI * 2), flip };
    case 'SPLINE': {
      const fit = zip(11, 21), ctrl = zip(10, 20);
      return ctrl.length > 1 || fit.length > 1 ? { type: 'SPLINE', layer, pts: fit.length > 1 ? fit : ctrl, ctrl, knots: all(40), degree: f(71, 3) } : null;
    }
    case 'SOLID': case '3DFACE': case 'TRACE': {
      const a: Pt = [f(10), f(20)], b: Pt = [f(11), f(21)], c: Pt = [f(12), f(22)], d: Pt = [f(13), f(23)];
      return { type: 'POLY', layer, pts: type === '3DFACE' ? [a, b, c, d] : [a, b, d, c], closed: true };
    }
    case 'INSERT': {
      const attribs: Record<string, string> = {};
      for (const a of follow) { let tag = '', val = ''; for (const [c, s] of a) { if (c === 2) tag = s; else if (c === 1) val = s; } if (tag) attribs[tag.toUpperCase()] = val; }
      const name = str.get(2)?.[0]; if (!name) return null;
      return { type: 'INSERT', layer, name, at: [f(10), f(20)], sx: f(41, 1) || 1, sy: f(42, 1) || 1, rot: f(50), cols: Math.max(1, f(70, 1)), rows: Math.max(1, f(71, 1)), dc: f(44), dr: f(45), attribs: follow.length ? attribs : undefined, flip };
    }
    case 'TEXT': case 'MTEXT': case 'ATTDEF': {
      if (type === 'ATTDEF') return null;
      const raw = (str.get(3) ?? []).join('') + (str.get(1)?.[0] ?? '');
      const text = cleanText(raw); if (!text) return null;
      // a justified TEXT keeps its real position in the second alignment point
      const at: Pt = type === 'TEXT' && (f(72) || f(73)) && num.has(11) ? [f(11), f(21)] : [f(10), f(20)];
      return { type: 'TEXT', layer, at, text, r: f(40), rot: f(50) };
    }
    default: return null;
  }
}

/** entities between two section markers; POLYLINE and INSERT swallow what follows them up to SEQEND */
function readEntities(pairs: Pair[], from: number, to: number, stop?: string): { ents: CadEntity[]; end: number } {
  const ents: CadEntity[] = [];
  let i = from;
  const chunk = (): { type: string; body: Pair[] } => { const type = pairs[i][1]; const body: Pair[] = []; i++; while (i < to && pairs[i][0] !== 0) body.push(pairs[i++]); return { type, body }; };
  while (i < to) {
    if (pairs[i][0] !== 0) { i++; continue; }
    if (stop && pairs[i][1] === stop) break;
    const { type, body } = chunk();
    const follow: Pair[][] = [];
    const hasFollow = type === 'POLYLINE' || (type === 'INSERT' && body.some(([c, v]) => c === 66 && v.trim() === '1'));
    if (hasFollow) {
      while (i < to && pairs[i][0] === 0 && (pairs[i][1] === 'VERTEX' || pairs[i][1] === 'ATTRIB')) follow.push(chunk().body);
      if (i < to && pairs[i][0] === 0 && pairs[i][1] === 'SEQEND') chunk();
    }
    const e = entityOf(type, body, follow); if (e) ents.push(e);
  }
  return { ents, end: i };
}

/** a DXF as text, or as the bytes of the file (text or binary DXF) */
export function parseDxf(src: string | Uint8Array): CadModel {
  const pairs = typeof src === 'string' ? pairsOf(src) : isBinaryDxf(src) ? pairsOfBinary(src) : pairsOf(decodeDxf(src));
  const model: CadModel = { version: '', header: {}, layers: new Map(), blocks: new Map(), entities: [] };
  let i = 0;
  while (i < pairs.length) {
    if (!(pairs[i][0] === 0 && pairs[i][1] === 'SECTION')) { i++; continue; }
    const name = pairs[i + 1]?.[1]; let end = i + 2;
    while (end < pairs.length && !(pairs[end][0] === 0 && pairs[end][1] === 'ENDSEC')) end++;
    const s = i + 2;
    if (name === 'HEADER') {
      for (let k = s; k < end; k++) {
        if (pairs[k][0] !== 9) continue;
        const key = pairs[k][1], vals: Pair[] = []; let j = k + 1; while (j < end && pairs[j][0] !== 9) vals.push(pairs[j++]);
        if (!vals.length) continue;
        if (vals[0][0] === 10) model.header[key] = [parseFloat(vals[0][1]), parseFloat(vals[1]?.[1] ?? '0')];
        else { const n = Number(vals[0][1]); model.header[key] = vals[0][0] >= 1 && vals[0][0] <= 9 || Number.isNaN(n) ? vals[0][1] : n; }
      }
      model.version = String(model.header['$ACADVER'] ?? '');
    } else if (name === 'TABLES') {
      for (let k = s; k < end; k++) {
        if (!(pairs[k][0] === 0 && pairs[k][1] === 'LAYER')) continue;
        let nm = '', flags = 0, colour = 7, j = k + 1;
        for (; j < end && pairs[j][0] !== 0; j++) { const [c, v] = pairs[j]; if (c === 2) nm = v; else if (c === 70) flags = parseInt(v, 10) || 0; else if (c === 62) colour = parseInt(v, 10) || 7; }
        // bit 1 is "frozen"; bit 2 only means "frozen in new viewports"
        if (nm) model.layers.set(nm, { frozen: (flags & 1) === 1, off: colour < 0 });
      }
    } else if (name === 'BLOCKS') {
      let k = s;
      while (k < end) {
        if (!(pairs[k][0] === 0 && pairs[k][1] === 'BLOCK')) { k++; continue; }
        let nm = '', bx = 0, by = 0, flags = 0, xref = '', j = k + 1;
        for (; j < end && pairs[j][0] !== 0; j++) { const [c, v] = pairs[j]; if (c === 2) nm = v; else if (c === 10) bx = parseFloat(v); else if (c === 20) by = parseFloat(v); else if (c === 70) flags = parseInt(v, 10) || 0; else if (c === 1) xref = v; }
        const r = readEntities(pairs, j, end, 'ENDBLK');
        if (nm) model.blocks.set(nm, { name: nm, base: [bx, by], anonymous: (flags & 1) === 1, xref: (flags & (4 | 32)) !== 0 || !!xref, entities: r.ents });
        k = r.end + 1;
      }
    } else if (name === 'ENTITIES') model.entities = readEntities(pairs, s, end).ents;
    i = end + 1;
  }
  return model;
}

const SENTINEL = 'AutoCAD Binary DXF\r\n\x1a\0';
export const isBinaryDxf = (b: Uint8Array) => b.length > 24 && SENTINEL.split('').every((c, i) => b[i] === c.charCodeAt(0));
/** a DWG file starts with its version, e.g. "AC1032"; a text DXF never does */
export const dwgVersion = (b: Uint8Array): string | null => { const h = String.fromCharCode(...b.subarray(0, 6)); return /^AC[12]\d\d\d$|^AC1\.\d\d?$|^MC0\.0$/.test(h) && b[6] !== 0x0d && b[6] !== 0x0a ? h : null; };

/**
 * Binary DXF: the same groups as the text form, with numbers stored as bytes. What kind of value follows
 * a group code depends on the code's range (see "Group code value types" in the DXF reference).
 */
function pairsOfBinary(b: Uint8Array): Pair[] {
  const out: Pair[] = [], v = new DataView(b.buffer, b.byteOffset, b.byteLength), n = b.length;
  // before release 13 a group code is one byte, and 255 says "a two-byte code follows"
  const wide = b[22] === 0 && b[23] === 0;
  const utf = new TextDecoder('utf-8', { fatal: true }), ansi = new TextDecoder('windows-1252');
  let i = 22;
  const str = () => { let j = i; while (j < n && b[j] !== 0) j++; const raw = b.subarray(i, j); i = j + 1; try { return utf.decode(raw); } catch { return ansi.decode(raw); } };
  while (i < n) {
    let c: number;
    if (wide) { if (i + 2 > n) break; c = v.getUint16(i, true); i += 2; }
    else { c = b[i++]; if (c === 255) { if (i + 2 > n) break; c = v.getUint16(i, true); i += 2; } }
    const k = c >= 1000 ? c - 1000 : c;
    let val: string;
    if (c === 1004 || (c >= 310 && c <= 319)) { const len = b[i]; i += 1 + len; val = ''; }
    else if (c === 1071 || (c >= 90 && c <= 99) || (c >= 420 && c <= 429) || (c >= 440 && c <= 459)) { if (i + 4 > n) break; val = String(v.getInt32(i, true)); i += 4; }
    else if (c >= 160 && c <= 169) { if (i + 8 > n) break; val = String(v.getBigInt64(i, true)); i += 8; }
    else if (c >= 290 && c <= 299) { val = String(b[i]); i += 1; }
    else if ((k >= 10 && k <= 59) || (c >= 110 && c <= 149) || (c >= 210 && c <= 239) || (c >= 460 && c <= 469)) { if (i + 8 > n) break; val = String(v.getFloat64(i, true)); i += 8; }
    else if ((k >= 60 && k <= 79) || (c >= 170 && c <= 179) || (c >= 270 && c <= 289) || (c >= 370 && c <= 389) || (c >= 400 && c <= 409)) { if (i + 2 > n) break; val = String(v.getInt16(i, true)); i += 2; }
    else val = str();
    out.push([c, val.trim()]);
    if (c === 0 && val === 'EOF') break;
  }
  return out;
}

/** DXF before the 2007 format is written in the drawing's code page, not UTF-8 */
export function decodeDxf(bytes: Uint8Array): string {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 4000)));
  const ver = /\$ACADVER\s+1\s+AC(\d+)/.exec(head)?.[1];
  if (ver && +ver >= 1021) return new TextDecoder('utf-8').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}
