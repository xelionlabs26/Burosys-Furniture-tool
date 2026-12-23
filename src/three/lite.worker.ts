// meshoptimizer is the package the model packer (tools/compress-models.mjs) uses; it is only loaded here
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';
import { lighter, type Copy, type Part } from './simplify.ts';

/** the parts of one model come in, their lighter copies go back */
self.onmessage = async (e: MessageEvent<{ id: number; parts: Part[] }>) => {
  const { id, parts } = e.data;
  try {
    await MeshoptSimplifier.ready;
    const copies: Copy[][] = parts.map(p => lighter(p, MeshoptSimplifier));
    postMessage({ id, copies }, { transfer: copies.flat().flatMap(c => (c && c !== 'same' ? [c.at.buffer, c.dir.buffer, c.ix.buffer, ...(c.uv ? [c.uv.buffer] : [])] : [])) });
  } catch (err) { postMessage({ id, error: String(err) }); }
};
