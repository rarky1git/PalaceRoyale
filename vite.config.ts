import { defineConfig, loadEnv, type Plugin } from 'vite'
import path from 'path'
import type { IncomingMessage } from 'http'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'

/**
 * Dev only: serves the Vercel API (api/index.ts) from the Vite dev server,
 * so `npm run dev` runs the whole app. On Vercel the same file runs as a
 * Vercel Function and this plugin isn't used.
 */
function localApi(): Plugin {
  return {
    name: 'palace-local-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = req.url ?? '';
        if (!url.startsWith('/api/') && url !== '/api') return next();
        try {
          const mod = await server.ssrLoadModule('/api/index.ts');
          const handler = mod.default as { fetch: (r: Request) => Promise<Response> };
          const body = await readBody(req);
          const headers = new Headers();
          for (const [k, v] of Object.entries(req.headers)) {
            if (typeof v === 'string') headers.set(k, v);
          }
          const request = new Request(`http://localhost${url}`, {
            method: req.method,
            headers,
            body: body.length && req.method !== 'GET' && req.method !== 'HEAD' ? body : undefined,
          });
          const response = await handler.fetch(request);
          res.statusCode = response.status;
          response.headers.forEach((value, key) => res.setHeader(key, value));
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch (e) {
          next(e as Error);
        }
      });
    },
  };
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export default defineConfig(({ mode }) => {
  // Make server-only variables (DATABASE_URL, NEON_REALTIME_*, ABLY_API_KEY) from .env.local
  // available to the local API. They are not exposed to the browser.
  const env = loadEnv(mode, process.cwd(), '');
  for (const key of ['DATABASE_URL', 'NEON_REALTIME_URL', 'NEON_REALTIME_SECRET', 'NEON_REALTIME_DB', 'ABLY_API_KEY', 'NEON_AUTH_BASE_URL', 'NEON_AUTH_JWKS_URL', 'PALACE_ACCOUNTS_ENABLED', 'PALACE_PUSH_PRIVATE_KEY']) {
    if (env[key] && !process.env[key]) process.env[key] = env[key];
  }

  return {
    plugins: [
      // The React and Tailwind plugins are both required for Make, even if
      // Tailwind is not being actively used – do not remove them
      react(),
      tailwindcss(),
      localApi(),
    ],
    resolve: {
      alias: {
        // Alias @ to the src directory
        '@': path.resolve(__dirname, './src/app'),
      },
    },

    // File types to support raw imports. Never add .css, .tsx, or .ts files to this.
    assetsInclude: ['**/*.svg', '**/*.csv'],
  }
})
