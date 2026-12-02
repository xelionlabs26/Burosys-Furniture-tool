import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { defineConfig, loadEnv, type Plugin } from 'vite';

/**
 * In development, serve the Vercel functions in /api from the Vite server, so `npm run dev`
 * runs the whole app. In production Vercel deploys them itself.
 */
function devApi(): Plugin {
  return {
    name: 'dev-api',
    configureServer(server) {
      Object.assign(process.env, loadEnv('development', process.cwd(), ''));
      server.middlewares.use(async (req: IncomingMessage, res: ServerResponse, next) => {
        const m = /^\/api\/([a-z-]+)(\?.*)?$/.exec(req.url ?? '');
        if (!m) return next();
        try {
          const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
          const raw = Buffer.concat(chunks).toString('utf8');
          let body: unknown = {}; try { body = raw ? JSON.parse(raw) : {}; } catch { /* leave empty */ }
          const mod = await server.ssrLoadModule(`/api/${m[1]}.ts`);
          const out = Object.assign(res, {
            status(code: number) { res.statusCode = code; return out; },
            json(data: unknown) { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(data)); return out; },
          });
          await mod.default(Object.assign(req, { body }), out);
        } catch (err) {
          if ((err as { code?: string }).code === 'ERR_LOAD_URL' || /Failed to load url/.test(String(err))) { res.statusCode = 404; res.end('Not found'); return; }
          console.error(err); res.statusCode = 500; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ error: 'Server error' }));
        }
      });
    },
  };
}

/**
 * The models folder (public/models) lists itself: every .glb in it, with the .json of the same name
 * if there is one, goes into models/manifest.json, which the app reads at start-up. Nobody has to
 * edit a list by hand. The Draco decoder for compressed models is served from three.js as well.
 */
function productModels(): Plugin {
  const dir = path.resolve('public/models'), dracoDir = path.resolve('node_modules/three/examples/jsm/libs/draco/gltf');
  const manifest = () => {
    if (!fs.existsSync(dir)) return { models: [] };
    const files = fs.readdirSync(dir), models: { sku: string; file: string; product?: unknown }[] = [];
    for (const file of files.filter(f => /\.glb$/i.test(f)).sort()) {
      const base = file.replace(/\.glb$/i, ''), sku = base.trim().toLowerCase().replace(/[\s_]+/g, '-');
      const side = files.find(f => f.toLowerCase() === `${base.toLowerCase()}.json`);
      let product: unknown;
      if (side) { try { product = JSON.parse(fs.readFileSync(path.join(dir, side), 'utf8')); } catch (e) { console.warn(`[models] ${side} is not valid JSON and was ignored: ${(e as Error).message}`); } }
      models.push({ sku, file, ...(product ? { product } : {}) });
    }
    return { models };
  };
  const draco = () => fs.existsSync(dracoDir) ? fs.readdirSync(dracoDir).filter(f => /\.(js|wasm)$/.test(f)) : [];
  return {
    name: 'product-models',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0];
        if (url === '/models/manifest.json') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(manifest())); return; }
        const m = /^\/draco\/([\w.-]+)$/.exec(url);
        if (m && draco().includes(m[1])) { res.setHeader('content-type', m[1].endsWith('.wasm') ? 'application/wasm' : 'text/javascript'); res.end(fs.readFileSync(path.join(dracoDir, m[1]))); return; }
        next();
      });
    },
    generateBundle() {
      const m = manifest();
      this.emitFile({ type: 'asset', fileName: 'models/manifest.json', source: JSON.stringify(m) });
      for (const f of draco()) this.emitFile({ type: 'asset', fileName: `draco/${f}`, source: fs.readFileSync(path.join(dracoDir, f)) });
      console.log(`[models] ${m.models.length} model${m.models.length === 1 ? '' : 's'} in public/models`);
    },
  };
}

export default defineConfig({
  plugins: [react(), devApi(), productModels()],
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
});
