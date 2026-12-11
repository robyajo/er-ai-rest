import { loadEnvFile } from 'node:process';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { warmAgyModelsCache } from './agy.js';
import { getClientToken, verifyClientToken } from './auth.js';
import { closeDb } from './db/index.js';
import { getRawHermesConfig } from './hermes.js';
import { startRouterAutoSync } from './router9.js';
import {
  agyRouter,
  docsRouter,
  gatewayRouter,
  hermesRouter,
  llamaRouter,
  router9Router,
} from './routes/index.js';
import type { AuthScope } from './types.js';

// Auto-load .env file if present
try {
  loadEnvFile();
} catch {
  // .env file not found or already provided via environment
}

type Env = {
  Variables: {
    authScope: AuthScope;
  };
};

const app = new Hono<Env>();

// Enable CORS for all routes
app.use('*', cors());

// API Key Authentication Middleware with Provider Separation
app.use('*', async (c, next) => {
  if (
    c.req.path === '/' ||
    c.req.path === '/health' ||
    c.req.path === '/docs' ||
    c.req.path === '/openapi.json'
  ) {
    return next();
  }

  const token = getClientToken(c);
  const auth = verifyClientToken(token);

  if (!auth.authenticated) {
    return c.json(
      {
        error: {
          message: auth.error || 'Unauthorized: Invalid or missing API key',
          type: 'invalid_request_error',
          code: 'invalid_api_key',
        },
      },
      auth.statusCode || 401
    );
  }

  c.set('authScope', auth.scope || 'all');
  return next();
});

// Mount Modular Route Handlers
app.route('/agy', agyRouter);
app.route('/llama', llamaRouter);
app.route('/hermes', hermesRouter);
app.route('/router', router9Router);
app.route('/', docsRouter);
app.route('/', gatewayRouter);

const port = Number(process.env.PORT) || 8060;
const host = process.env.HOST || '0.0.0.0';

const server = serve(
  {
    fetch: app.fetch,
    port,
    hostname: host,
  },
  (info) => {
    console.log(
      `🚀 er-ai-rest server running on http://${info.address}:${info.port}`
    );
    // Non-blocking warmup of AGY dynamic models, DB-backed Hermes config, and 9Router/OpenRouter free combo sync
    warmAgyModelsCache();
    getRawHermesConfig().catch(() => {});
    startRouterAutoSync();
  }
);

const shutdown = async () => {
  server.close();
  await closeDb().catch(() => {});
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
