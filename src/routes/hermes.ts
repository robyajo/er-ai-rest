import { Hono, type Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import { randomUUID } from 'node:crypto';
import { getForbiddenMessage, isScopeAllowedForProvider } from '../auth.js';
import { checkDbHealth } from '../db/index.js';
import {
  clearResponseCache,
  deleteConversationSession,
  detectLocalHermes,
  executeHermes,
  executeHermesStream,
  getConversationSession,
  getEffectiveHermesMemory,
  getHermesConfig,
  getHermesLocalStats,
  getHermesModels,
  getRawHermesConfig,
  listConversationSessions,
  prepareMessagesWithHermesMemory,
  preparePromptWithHermesMemory,
  recordConversationTurn,
  resetHermesConfig,
  resolveHermesFlags,
  resolveSessionId,
  syncHermesMemoryToDb,
  updateHermesConfig,
  updateHermesMemoryInDb,
} from '../hermes.js';
import {
  formatOpenAIChunk,
  formatOpenAIResponse,
  messagesToPrompt,
} from '../openai.js';
import type {
  AuthScope,
  ChatRequest,
  HermesConfigUpdate,
  OpenAIChatRequest,
} from '../types.js';

type Env = {
  Variables: {
    authScope: AuthScope;
  };
};

export const hermesRouter = new Hono<Env>();

hermesRouter.use('*', async (c, next) => {
  const scope = c.get('authScope');
  if (!isScopeAllowedForProvider(scope, 'hermes')) {
    return c.json(
      {
        error: {
          message: getForbiddenMessage(scope, 'hermes'),
          type: 'permission_denied',
          code: 'forbidden_provider',
        },
      },
      403
    );
  }
  return next();
});

// GET /hermes/status — Local Hermes & Neon DB status
hermesRouter.get('/status', async (c) => {
  const [rawCfg, dbHealth, stats] = await Promise.all([
    getRawHermesConfig(),
    checkDbHealth(),
    getHermesLocalStats(),
  ]);
  const detection = detectLocalHermes(rawCfg);

  return c.json({
    status: 'ok',
    hermes_enabled: rawCfg.enabled,
    memory_enabled: rawCfg.memoryEnabled,
    conversation_memory_enabled: rawCfg.conversationMemoryEnabled,
    hermes_provider_enabled: rawCfg.hermesProviderEnabled,
    response_cache_enabled: rawCfg.responseCacheEnabled,
    detection,
    local_sizes: stats,
    database: dbHealth,
  });
});

// GET /hermes/config — Read current Hermes integration config (persisted in Neon Postgres)
hermesRouter.get('/config', async (c) => {
  const fresh = c.req.query('fresh') === 'true';
  const [config, dbHealth] = await Promise.all([
    getHermesConfig(fresh),
    checkDbHealth(),
  ]);
  return c.json({
    config,
    database: dbHealth,
  });
});

// PUT /hermes/config & PATCH /hermes/config — Update & persist Hermes config to Neon Postgres
async function handleUpdateConfig(c: Context) {
  const body = await c.req.json<HermesConfigUpdate>().catch(() => null);
  if (!body || typeof body !== 'object') {
    return c.json({ error: 'Invalid JSON configuration payload' }, 400);
  }

  try {
    const result = await updateHermesConfig(body);
    return c.json({
      success: true,
      persisted_to_db: result.persistedToDb,
      config: result.config,
    });
  } catch (err: any) {
    return c.json(
      {
        error: {
          message: err?.message || 'Invalid Hermes configuration',
          type: 'invalid_request_error',
        },
      },
      400
    );
  }
}

hermesRouter.put('/config', handleUpdateConfig);
hermesRouter.patch('/config', handleUpdateConfig);

// POST /hermes/config/reset — Reset config to environment defaults
hermesRouter.post('/config/reset', async (c) => {
  const result = await resetHermesConfig();
  return c.json({
    success: true,
    persisted_to_db: result.persistedToDb,
    config: result.config,
  });
});

// GET /hermes/memory — Inspect active Hermes memory (MEMORY.md + USER.md / Neon snapshot)
hermesRouter.get('/memory', async (c) => {
  const fresh = c.req.query('fresh') === 'true';
  const config = await getRawHermesConfig();
  const memory = await getEffectiveHermesMemory(config, fresh);

  return c.json({
    source: memory.source,
    memory_enabled: config.enabled && config.memoryEnabled,
    memory_max_chars: config.memoryMaxChars,
    memory_md: memory.memoryMd,
    user_md: memory.userMd,
  });
});

// POST /hermes/memory/sync — Sync local ~/.hermes/memories/* into Neon Postgres
hermesRouter.post('/memory/sync', async (c) => {
  const result = await syncHermesMemoryToDb();
  return c.json({
    success: true,
    ...result,
  });
});

// PUT /hermes/memory — Update curated memory snapshot in Neon Postgres (and optionally local files)
hermesRouter.put('/memory', async (c) => {
  const body = await c.req
    .json<{
      memory_md?: string;
      user_md?: string;
      write_to_local_files?: boolean;
    }>()
    .catch(() => null);

  if (!body || (body.memory_md === undefined && body.user_md === undefined)) {
    return c.json(
      { error: 'Provide memory_md and/or user_md to update' },
      400
    );
  }

  const result = await updateHermesMemoryInDb(body);
  return c.json({
    success: true,
    ...result,
  });
});

// POST /hermes/cache/clear — Clear in-memory response cache
hermesRouter.post('/cache/clear', (c) => {
  const cleared = clearResponseCache();
  return c.json({ success: true, cleared_entries: cleared });
});

// GET /hermes/sessions — List stored conversation memory sessions
hermesRouter.get('/sessions', async (c) => {
  const limit = Number(c.req.query('limit')) || 30;
  const sessions = await listConversationSessions(limit);
  return c.json({
    total: sessions.length,
    sessions,
  });
});

// GET /hermes/sessions/:id — Get conversation session and messages
hermesRouter.get('/sessions/:id', async (c) => {
  const id = c.req.param('id');
  const detail = await getConversationSession(id);
  if (!detail) {
    return c.json({ error: 'Conversation session not found' }, 404);
  }
  return c.json(detail);
});

// DELETE /hermes/sessions/:id — Delete conversation memory session
hermesRouter.delete('/sessions/:id', async (c) => {
  const id = c.req.param('id');
  const deleted = await deleteConversationSession(id);
  if (!deleted) {
    return c.json({ error: 'Conversation session not found' }, 404);
  }
  return c.json({ success: true, deleted_id: id });
});

// GET /hermes/models & GET /hermes/v1/models
hermesRouter.get('/models', async (c) => {
  const cfg = await getRawHermesConfig();
  const models = cfg.enabled && cfg.hermesProviderEnabled ? getHermesModels() : [];
  return c.json({
    total: models.length,
    enabled: cfg.enabled && cfg.hermesProviderEnabled,
    models,
  });
});

hermesRouter.get('/v1/models', async (c) => {
  const cfg = await getRawHermesConfig();
  const models = cfg.enabled && cfg.hermesProviderEnabled ? getHermesModels() : [];
  return c.json({
    object: 'list',
    data: models.map((m) => ({
      id: m.id,
      object: 'model',
      created: 1793568000,
      owned_by: 'hermes-agent',
      name: m.name,
      description: m.description,
      provider: 'hermes',
    })),
  });
});

// POST /hermes/api/chat — Direct Hermes Agent execution
hermesRouter.post('/api/chat', async (c) => {
  const cfg = await getRawHermesConfig();
  if (!cfg.enabled || !cfg.hermesProviderEnabled) {
    return c.json(
      {
        error: {
          message:
            'Hermes provider is currently disabled. Enable `enabled` and `hermes_provider_enabled` via PUT /hermes/config.',
          type: 'permission_denied',
          code: 'hermes_provider_disabled',
        },
      },
      403
    );
  }

  const body = await c.req.json<ChatRequest>().catch(() => null);
  if (!body || !body.prompt) {
    return c.json({ error: 'Missing required field: prompt' }, 400);
  }

  const sessionId = resolveSessionId(c, body);
  const { memoryOverride } = resolveHermesFlags(c, body);
  const prepared = await preparePromptWithHermesMemory({
    prompt: body.prompt,
    sessionId,
    memoryOverride,
  });

  const chatReq: ChatRequest = {
    ...body,
    prompt: prepared.effectivePrompt,
    conversation_id: sessionId,
    provider: 'hermes',
  };

  if (chatReq.stream) {
    return streamSSE(c, async (stream) => {
      await executeHermesStream(
        chatReq,
        async (delta) => {
          await stream.writeSSE({
            event: 'delta',
            data: JSON.stringify({ text: delta }),
          });
        },
        async (result) => {
          await recordConversationTurn({
            sessionId,
            userMessage: body.prompt,
            assistantMessage: result.response,
            provider: 'hermes',
            model: body.model || cfg.hermesModel || 'hermes-agent',
            memoryOverride,
          });
          await stream.writeSSE({
            event: 'done',
            data: JSON.stringify({
              ...result,
              memory_applied: prepared.memoryApplied,
            }),
          });
        },
        async (error) => {
          await stream.writeSSE({
            event: 'error',
            data: JSON.stringify({ error }),
          });
        }
      );
    });
  }

  const result = await executeHermes(chatReq);
  if (result.success && result.response) {
    await recordConversationTurn({
      sessionId,
      userMessage: body.prompt,
      assistantMessage: result.response,
      provider: 'hermes',
      model: body.model || cfg.hermesModel || 'hermes-agent',
      memoryOverride,
    });
  }
  return c.json({ ...result, memory_applied: prepared.memoryApplied });
});

// POST /hermes/v1/chat/completions — OpenAI-compatible Hermes Agent endpoint
hermesRouter.post('/v1/chat/completions', async (c) => {
  const cfg = await getRawHermesConfig();
  if (!cfg.enabled || !cfg.hermesProviderEnabled) {
    return c.json(
      {
        error: {
          message:
            'Hermes provider is currently disabled. Enable `enabled` and `hermes_provider_enabled` via PUT /hermes/config.',
          type: 'permission_denied',
          code: 'hermes_provider_disabled',
        },
      },
      403
    );
  }

  const body = await c.req.json<OpenAIChatRequest>().catch(() => null);
  if (!body || !body.messages || body.messages.length === 0) {
    return c.json({ error: 'Missing required field: messages' }, 400);
  }

  const sessionId = resolveSessionId(c, body);
  const { memoryOverride } = resolveHermesFlags(c, body);
  const prepared = await prepareMessagesWithHermesMemory({
    messages: body.messages,
    sessionId,
    memoryOverride,
  });

  const prompt = messagesToPrompt(prepared.effectiveMessages);
  const model = body.model || cfg.hermesModel || 'hermes-agent';
  const reqId = `chatcmpl-${randomUUID()}`;
  const lastUserMsg =
    [...body.messages].reverse().find((m) => m.role === 'user')?.content || '';

  if (body.stream) {
    return streamSSE(c, async (stream) => {
      await stream.writeSSE({
        data: JSON.stringify(
          formatOpenAIChunk(reqId, model, '', null, 'assistant')
        ),
      });

      await executeHermesStream(
        {
          prompt,
          messages: prepared.effectiveMessages,
          model,
          conversation_id: sessionId,
          stream: true,
          temperature: body.temperature,
          max_tokens: body.max_tokens,
        },
        async (delta) => {
          await stream.writeSSE({
            data: JSON.stringify(formatOpenAIChunk(reqId, model, delta, null)),
          });
        },
        async (result) => {
          await recordConversationTurn({
            sessionId,
            userMessage: lastUserMsg,
            assistantMessage: result.response,
            provider: 'hermes',
            model,
            memoryOverride,
          });
          await stream.writeSSE({
            data: JSON.stringify(formatOpenAIChunk(reqId, model, '', 'stop')),
          });
          await stream.writeSSE({ data: '[DONE]' });
        },
        async (error) => {
          await stream.writeSSE({
            data: JSON.stringify({
              error: { message: error, type: 'hermes_error' },
            }),
          });
          await stream.writeSSE({ data: '[DONE]' });
        }
      );
    });
  }

  const result = await executeHermes({
    prompt,
    messages: prepared.effectiveMessages,
    model,
    conversation_id: sessionId,
    stream: false,
    temperature: body.temperature,
    max_tokens: body.max_tokens,
  });

  if (!result.success && result.error) {
    return c.json(
      {
        error: {
          message: result.error,
          type: 'hermes_error',
        },
      },
      500
    );
  }

  await recordConversationTurn({
    sessionId,
    userMessage: lastUserMsg,
    assistantMessage: result.response,
    provider: 'hermes',
    model,
    memoryOverride,
  });

  return c.json(
    formatOpenAIResponse(reqId, model, result.response, result.usage)
  );
});
