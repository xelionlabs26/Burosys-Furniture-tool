#!/usr/bin/env node
/**
 * Makes product models (.glb) much smaller to download, without changing how they look.
 *
 *   npm run compress-models                 every model in public/models
 *   npm run compress-models -- a.glb b.glb  just these files
 *   npm run compress-models -- --out dir    write the results to another folder
 *
 * The shapes are packed with meshoptimizer (the EXT_meshopt_compression extension, which the app
 * reads): positions keep about a tenth of a millimetre, texture coordinates about 1/30 000 of a repeat,
 * and the direction of each surface 8 bits a component. Pictures inside the model are left as they are.
 * A model that is already packed (or packed with Draco) is left alone, so running this twice is safe.
 * Every packed file is unpacked again and checked against the original before it is written.
 */
import fs from 'node:fs';
import path from 'node:path';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const EXT = 'EXT_meshopt_compression', QUANT = 'KHR_mesh_quantization';
const COMP = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const N = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const align4 = n => (n + 3) & ~3;

function readGlb(buf) {
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error('not a .glb file');
  let o = 12, json, bin;
  while (o < buf.length) {
    const len = buf.readUInt32LE(o), type = buf.readUInt32LE(o + 4), data = buf.subarray(o + 8, o + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(data.toString('utf8')); else if (type === 0x004e4942) bin = data;
    o += 8 + len;
  }
  return { json, bin };
}
function writeGlb(json, bin) {
  let js = Buffer.from(JSON.stringify(json), 'utf8'); js = Buffer.concat([js, Buffer.alloc(align4(js.length) - js.length, 0x20)]);
  const b = Buffer.concat([bin, Buffer.alloc(align4(bin.length) - bin.length)]);
  const head = Buffer.alloc(12); head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + b.length, 8);
  const ch = (len, type) => { const h = Buffer.alloc(8); h.writeUInt32LE(len, 0); h.writeUInt32LE(type, 4); return h; };
  return Buffer.concat([head, ch(js.length, 0x4e4f534a), js, ch(b.length, 0x004e4942), b]);
}

/** an accessor's values as a tightly packed typed array */
function readAccessor(json, bin, i) {
  const a = json.accessors[i], n = N[a.type], T = COMP[a.componentType], bv = json.bufferViews[a.bufferView];
  const out = new T(a.count * n), el = n * T.BYTES_PER_ELEMENT, stride = bv.byteStride || el, start = (bv.byteOffset || 0) + (a.byteOffset || 0);
  for (let v = 0; v < a.count; v++) {
    const src = bin.subarray(start + v * stride, start + v * stride + el);
    out.set(new T(src.buffer.slice(src.byteOffset, src.byteOffset + el)), v * n);
  }
  return out;
}

export async function compress(input) {
  const { json, bin } = readGlb(input);
  const used = new Set([...(json.extensionsUsed ?? [])]);
  if (used.has(EXT) || used.has('KHR_meshopt_compression') || used.has('KHR_draco_mesh_compression')) return { skipped: 'already compressed' };
  if (json.skins?.length || json.animations?.length) return { skipped: 'has animation or skinning' };
  if ((json.buffers ?? []).length !== 1 || json.buffers[0].uri) return { skipped: 'not a single-file .glb' };

  // which accessors the meshes use, and how many primitives share each
  const role = new Map(), share = new Map();
  for (const m of json.meshes ?? []) for (const p of m.primitives) {
    if (p.targets?.length) return { skipped: 'has morph targets' };
    for (const [k, a] of Object.entries(p.attributes)) { role.set(a, k); share.set(a, (share.get(a) ?? 0) + 1); }
    if (p.indices != null) { role.set(p.indices, 'INDICES'); share.set(p.indices, (share.get(p.indices) ?? 0) + 1); }
  }
  for (const a of role.keys()) if (json.accessors[a].sparse || json.accessors[a].bufferView == null) return { skipped: 'has sparse accessors' };
  // bufferViews that hold anything other than mesh data (pictures) are kept as they are
  const meshViews = new Set([...role.keys()].map(a => json.accessors[a].bufferView));
  for (let i = 0; i < json.accessors.length; i++) if (!role.has(i) && meshViews.has(json.accessors[i].bufferView)) return { skipped: 'mesh data shared with other uses' };

  // read every mesh accessor, then reorder each primitive's vertices so they pack tighter
  const data = new Map(), counts = new Map();
  for (const a of role.keys()) { data.set(a, readAccessor(json, bin, a)); counts.set(a, json.accessors[a].count); }
  for (const m of json.meshes ?? []) for (const p of m.primitives) {
    const acc = [...Object.values(p.attributes), p.indices];
    if (p.indices == null || (p.mode ?? 4) !== 4 || acc.some(a => share.get(a) !== 1)) continue;
    const idx = Uint32Array.from(data.get(p.indices)), vcount = counts.get(p.attributes.POSITION);
    if (idx.length % 3) continue;
    const [remap, unique] = MeshoptEncoder.reorderMesh(idx, true, false);
    data.set(p.indices, idx);
    for (const a of Object.values(p.attributes)) {
      const n = N[json.accessors[a].type], src = data.get(a), dst = new src.constructor(unique * n);
      for (let v = 0; v < vcount; v++) if (remap[v] !== 0xffffffff) dst.set(src.subarray(v * n, v * n + n), remap[v] * n);
      data.set(a, dst); counts.set(a, unique);
    }
  }

  const views = [], chunks = [], fallbackViews = [];
  let off = 0, fallback = 0;
  const push = b => { const at = off; chunks.push(Buffer.from(b.buffer, b.byteOffset, b.byteLength)); const pad = align4(b.byteLength) - b.byteLength; if (pad) chunks.push(Buffer.alloc(pad)); off += align4(b.byteLength); return at; };
  // pictures and other plain data first
  const viewMap = new Map();
  json.bufferViews.forEach((bv, i) => {
    if (meshViews.has(i)) return;
    const s = bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
    viewMap.set(i, views.length); views.push({ ...bv, buffer: 0, byteOffset: push(s) });
  });
  for (const img of json.images ?? []) if (img.bufferView != null) img.bufferView = viewMap.get(img.bufferView);

  let quantized = false; const errors = { position: 0, uv: 0, normal: 0 };
  for (const [a, kind] of role) {
    const acc = json.accessors[a], n = N[acc.type], count = counts.get(a), src = data.get(a);
    let raw, size, mode, filter, decode;
    if (kind === 'INDICES') {
      const max = src.reduce((m, v) => Math.max(m, v), 0), T = max < 65536 ? Uint16Array : Uint32Array;
      raw = T.from(src); size = T.BYTES_PER_ELEMENT; acc.componentType = size === 2 ? 5123 : 5125;
      mode = acc.count % 3 === 0 && role.get(a) === 'INDICES' && [...(json.meshes ?? [])].some(m => m.primitives.some(p => p.indices === a && (p.mode ?? 4) === 4)) ? 'TRIANGLES' : 'INDICES';
      decode = T;
    } else if (acc.componentType === 5126 && kind === 'NORMAL' && n === 3) {
      const v4 = new Float32Array(count * 4); for (let v = 0; v < count; v++) v4.set(src.subarray(v * 3, v * 3 + 3), v * 4);
      raw = MeshoptEncoder.encodeFilterOct(v4, count, 4, 8); size = 4; mode = 'ATTRIBUTES'; filter = 'OCTAHEDRAL';
      acc.componentType = 5120; acc.normalized = true; delete acc.min; delete acc.max; quantized = true; decode = Int8Array;
    } else if (acc.componentType === 5126 && (kind === 'POSITION' || kind.startsWith('TEXCOORD'))) {
      // texture coordinates keep about 1/30 000 of a repeat however far from zero they run (SketchUp's can reach thousands)
      let big = 0; for (const x of src) big = Math.max(big, Math.abs(x));
      const bits = kind === 'POSITION' ? 16 : Math.min(24, Math.max(16, Math.ceil(Math.log2(big + 1)) + 15));
      raw = MeshoptEncoder.encodeFilterExp(src, count, n * 4, bits, kind === 'POSITION' ? 'SharedComponent' : 'Separate');
      size = n * 4; mode = 'ATTRIBUTES'; filter = 'EXPONENTIAL'; decode = Float32Array;
    } else if ((n * COMP[acc.componentType].BYTES_PER_ELEMENT) % 4 === 0) {
      raw = new Uint8Array(src.buffer, src.byteOffset, src.byteLength); size = n * COMP[acc.componentType].BYTES_PER_ELEMENT; mode = 'ATTRIBUTES'; decode = COMP[acc.componentType];
    } else return { skipped: `attribute ${kind} has an unusual layout` };
    const bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
    const packed = MeshoptEncoder.encodeGltfBuffer(bytes, count, size, mode);

    // unpack again and compare with the original
    const back = new Uint8Array(count * size); MeshoptDecoder.decodeGltfBuffer(back, count, size, packed, mode, filter);
    const got = new decode(back.buffer);
    if (kind === 'INDICES') {
      // the triangle packer may start a triangle at another corner; the triangle and its facing stay the same
      const same = (i, r) => got[i] === src[i + r % 3] && got[i + 1] === src[i + (r + 1) % 3] && got[i + 2] === src[i + (r + 2) % 3];
      if (mode === 'TRIANGLES') { for (let i = 0; i < src.length; i += 3) if (!same(i, 0) && !same(i, 1) && !same(i, 2)) throw new Error('triangles changed'); }
      else for (let i = 0; i < src.length; i++) if (got[i] !== src[i]) throw new Error('indices changed');
    }
    else if (filter === 'OCTAHEDRAL') {
      for (let v = 0; v < count; v++) {
        const x = got[v * 4] / 127, y = got[v * 4 + 1] / 127, z = got[v * 4 + 2] / 127, l = Math.hypot(x, y, z) || 1;
        const sl = Math.hypot(src[v * 3], src[v * 3 + 1], src[v * 3 + 2]); if (sl < 0.5) continue; // an empty normal in the original
        const dot = (x * src[v * 3] + y * src[v * 3 + 1] + z * src[v * 3 + 2]) / l / sl; errors.normal = Math.max(errors.normal, Math.acos(Math.min(1, dot)) * 180 / Math.PI);
      }
    } else if (filter === 'EXPONENTIAL') {
      let e = 0; for (let i = 0; i < src.length; i++) e = Math.max(e, Math.abs(got[i] - src[i]));
      if (kind === 'POSITION') {
        errors.position = Math.max(errors.position, e);
        acc.min = [...Array(n).keys()].map(c => { let m = Infinity; for (let v = 0; v < count; v++) m = Math.min(m, got[v * n + c]); return m; });
        acc.max = [...Array(n).keys()].map(c => { let m = -Infinity; for (let v = 0; v < count; v++) m = Math.max(m, got[v * n + c]); return m; });
      } else errors.uv = Math.max(errors.uv, e);
    }

    const at = push(packed);
    const view = { buffer: 1, byteOffset: fallback, byteLength: count * size, extensions: { [EXT]: { buffer: 0, byteOffset: at, byteLength: packed.byteLength, byteStride: size, mode, count, ...(filter ? { filter } : {}) } } };
    if (mode === 'ATTRIBUTES') view.byteStride = size;
    fallback += align4(count * size); fallbackViews.push(view);
    acc.bufferView = views.length; acc.byteOffset = 0; acc.count = count; views.push(view);
  }

  json.bufferViews = views;
  json.buffers = [{ byteLength: off }, { byteLength: fallback, extensions: { [EXT]: { fallback: true } } }];
  json.extensionsUsed = [...new Set([...(json.extensionsUsed ?? []), EXT, ...(quantized ? [QUANT] : [])])];
  json.extensionsRequired = [...new Set([...(json.extensionsRequired ?? []), EXT, ...(quantized ? [QUANT] : [])])];
  return { out: writeGlb(json, Buffer.concat(chunks)), errors };
}

async function main() {
  await MeshoptEncoder.ready; await MeshoptDecoder.ready;
  const args = process.argv.slice(2), oi = args.indexOf('--out'), outDir = oi >= 0 ? args.splice(oi, 2)[1] : null;
  const files = args.length ? args : fs.readdirSync('public/models').filter(f => /\.glb$/i.test(f)).map(f => path.join('public/models', f));
  for (const f of files) {
    const before = fs.readFileSync(f), name = path.basename(f);
    try {
      const r = await compress(before);
      if (r.skipped) { console.log(`${name}: left as it is (${r.skipped})`); continue; }
      const dest = outDir ? path.join(outDir, name) : f;
      if (outDir) fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(dest, r.out);
      const kb = n => `${Math.round(n / 1024)} KB`, e = r.errors;
      console.log(`${name}: ${kb(before.length)} → ${kb(r.out.length)}  (largest change: position ${e.position.toExponential(1)} model units, texture ${e.uv.toExponential(1)}, surface direction ${e.normal.toFixed(2)}°)`);
    } catch (err) { console.error(`${name}: could not be compressed: ${err.message}`); process.exitCode = 1; }
  }
}
if (import.meta.url === `file://${process.argv[1]}`) await main();
