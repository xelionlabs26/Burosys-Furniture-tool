/** A tiny DXF writer for tests: just enough of the format to draw plans, blocks and labels. */
type Opt = { sx?: number; sy?: number; rot?: number; cols?: number; rows?: number; dc?: number; dr?: number; flip?: boolean; paper?: boolean };
const g = (...pairs: (string | number)[]) => pairs.join('\n');

export const line = (layer: string, x1: number, y1: number, x2: number, y2: number, o: Opt = {}) => g(0, 'LINE', 8, layer, ...(o.paper ? [67, 1] : []), 10, x1, 20, y1, 11, x2, 21, y2);
export const poly = (layer: string, pts: [number, number, number?][], closed = true) => g(0, 'LWPOLYLINE', 8, layer, 90, pts.length, 70, closed ? 1 : 0, ...pts.flatMap(p => [10, p[0], 20, p[1], ...(p[2] ? [42, p[2]] : [])]));
export const rect = (layer: string, x0: number, y0: number, x1: number, y1: number) => poly(layer, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
export const circle = (layer: string, x: number, y: number, r: number) => g(0, 'CIRCLE', 8, layer, 10, x, 20, y, 40, r);
export const arc = (layer: string, x: number, y: number, r: number, a0: number, a1: number) => g(0, 'ARC', 8, layer, 10, x, 20, y, 40, r, 50, a0, 51, a1);
export const text = (layer: string, x: number, y: number, s: string, h = 0.2) => g(0, 'MTEXT', 8, layer, 10, x, 20, y, 40, h, 1, s);
export const insert = (layer: string, name: string, x: number, y: number, o: Opt = {}) =>
  g(0, 'INSERT', 8, layer, 2, name, 10, x, 20, y, 41, o.sx ?? 1, 42, o.sy ?? 1, 50, o.rot ?? 0, ...(o.cols ? [70, o.cols, 44, o.dc ?? 0] : []), ...(o.rows ? [71, o.rows, 45, o.dr ?? 0] : []), ...(o.flip ? [210, 0, 220, 0, 230, -1] : []));

export interface Drawing {
  header?: Record<string, number | string>;
  /** layer name → flags (1 = frozen) */
  layers?: Record<string, number>;
  blocks?: { name: string; base?: [number, number]; ents: string[] }[];
  ents: string[];
}
export function dxf(d: Drawing): string {
  const head = Object.entries({ $ACADVER: 'AC1018', ...d.header }).map(([k, v]) => g(9, k, typeof v === 'number' ? 70 : 1, v));
  return [
    g(0, 'SECTION', 2, 'HEADER'), ...head, g(0, 'ENDSEC'),
    g(0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER'), ...Object.entries(d.layers ?? {}).map(([n, f]) => g(0, 'LAYER', 2, n, 70, f, 62, 7)), g(0, 'ENDTAB', 0, 'ENDSEC'),
    g(0, 'SECTION', 2, 'BLOCKS'), ...(d.blocks ?? []).flatMap(b => [g(0, 'BLOCK', 8, '0', 2, b.name, 70, 0, 10, b.base?.[0] ?? 0, 20, b.base?.[1] ?? 0), ...b.ents, g(0, 'ENDBLK')]), g(0, 'ENDSEC'),
    g(0, 'SECTION', 2, 'ENTITIES'), ...d.ents, g(0, 'ENDSEC', 0, 'EOF'),
  ].join('\n');
}

/**
 * The same drawing as a binary DXF. `wide` writes two-byte group codes (release 13 and later);
 * without it, codes are one byte and 255 marks a two-byte code, as release 12 wrote them.
 */
export function binary(textDxf: string, wide = true): Uint8Array {
  const lines = textDxf.split('\n'), out: number[] = [...'AutoCAD Binary DXF\r\n\x1a\0'].map(c => c.charCodeAt(0));
  const buf = new DataView(new ArrayBuffer(8));
  const put = (n: number) => { for (let i = 0; i < n; i++) out.push(buf.getUint8(i)); };
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const c = parseInt(lines[i], 10), v = lines[i + 1];
    if (wide) { buf.setUint16(0, c, true); put(2); } else if (c >= 255) { out.push(255); buf.setUint16(0, c, true); put(2); } else out.push(c);
    const k = c >= 1000 ? c - 1000 : c;
    if (c === 1004 || (c >= 310 && c <= 319)) { const hex = v.trim(); out.push(hex.length / 2); for (let j = 0; j < hex.length; j += 2) out.push(parseInt(hex.slice(j, j + 2), 16)); }
    else if (c === 1071 || (c >= 90 && c <= 99) || (c >= 420 && c <= 429) || (c >= 440 && c <= 459)) { buf.setInt32(0, parseInt(v, 10), true); put(4); }
    else if (c >= 160 && c <= 169) { buf.setBigInt64(0, BigInt(v.trim()), true); put(8); }
    else if (c >= 290 && c <= 299) out.push(parseInt(v, 10));
    else if ((k >= 10 && k <= 59) || (c >= 110 && c <= 149) || (c >= 210 && c <= 239) || (c >= 460 && c <= 469)) { buf.setFloat64(0, parseFloat(v), true); put(8); }
    else if ((k >= 60 && k <= 79) || (c >= 170 && c <= 179) || (c >= 270 && c <= 289) || (c >= 370 && c <= 389) || (c >= 400 && c <= 409)) { buf.setInt16(0, parseInt(v, 10), true); put(2); }
    else { out.push(...new TextEncoder().encode(v), 0); }
  }
  return new Uint8Array(out);
}
