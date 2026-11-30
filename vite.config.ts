import react from '@vitejs/plugin-react';
import type { IncomingMessage, ServerResponse } from 'node:http';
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

export default defineConfig({
  plugins: [react(), devApi()],
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
});
