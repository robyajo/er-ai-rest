import { Hono, type Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import { randomUUID } from 'node:crypto';
import {
  executeAgy,
  executeAgyStream,
  fetchAgyDynamicModels,
} from '../agy.js';
import { getForbiddenMessage, isScopeAllowedForProvider } from '../auth.js';
import { checkDbHealth } from '../db/index.js';
import {
  executeHermes,
  executeHermesStream,
  getCachedChatResponse,
  getHermesConfig,
  getHermesModels,
  getRawHermesConfig,
  isHermesTarget,
  isResponseCacheActive,
  makeResponseCacheKey,
  prepareMessagesWithHermesMemory,
  preparePromptWithHermesMemory,
  recordConversationTurn,
  resolveHermesFlags,
  resolveSessionId,
  setCachedChatResponse,
  updateHermesConfig,
} from '../hermes.js';
import {
  executeLlamaCpp,
  executeLlamaCppStream,
  fetchLlamaDynamicModels,
  forwardLlamaChatCompletions,
  forwardLlamaCompletions,
  forwardLlamaNativeCompletion,
  isLlamaCppTarget,
  isLlamaServerReachable,
  scanAllLocalGgufFiles,
} from '../llamacpp.js';
import {
  formatOpenAIChunk,
  formatOpenAICompletionChunk,
  formatOpenAICompletionResponse,
  formatOpenAIResponse,
  messagesToPrompt,
} from '../openai.js';
import {
  executeRouter,
  executeRouterStream,
  fetchRouterDynamicModels,
  forwardRouterChatCompletions,
  getRouterComboName,
  getRouterSyncStatus,
  isNineRouterReachable,
  isRouterTarget,
} from '../router9.js';
import type {
  AuthScope,
  ChatRequest,
  HermesConfigUpdate,
  ModelInfo,
  OpenAIChatRequest,
  OpenAICompletionRequest,
} from '../types.js';

type Env = {
  Variables: {
    authScope: AuthScope;
  };
};

export const gatewayRouter = new Hono<Env>();

// Helper: Dynamically discover all live models from Antigravity, llama.cpp, 9Router/OpenRouter, and optional Hermes
export async function getAllAvailableModels(fresh = false): Promise<ModelInfo[]> {
  const [agyModels, llamaModels, routerModels, hermesCfg] = await Promise.all([
    fetchAgyDynamicModels(fresh),
    fetchLlamaDynamicModels(fresh),
    fetchRouterDynamicModels(fresh),
    getRawHermesConfig(),
  ]);

  const modelsMap = new Map<string, ModelInfo>();
  for (const m of agyModels) {
    modelsMap.set(m.id, m);
  }
  for (const m of llamaModels) {
    modelsMap.set(m.id, m);
  }
  for (const m of routerModels) {
    modelsMap.set(m.id, m);
  }
  if (hermesCfg.enabled && hermesCfg.hermesProviderEnabled) {
    for (const m of getHermesModels()) {
      modelsMap.set(m.id, m);
    }
  }

  return Array.from(modelsMap.values());
}

// GET / — Service Info & Architecture Overview
gatewayRouter.get('/', async (c) => {
  const [llamaServerUp, nineRouterUp, dbHealth, hermesCfg] = await Promise.all([
    isLlamaServerReachable(),
    isNineRouterReachable(),
    checkDbHealth(),
    getRawHermesConfig(),
  ]);
  const localGgufs = scanAllLocalGgufFiles();
  const routerStatus = getRouterSyncStatus();

  return c.json({
    service: 'er-ai-rest',
    description:
      'Universal REST & OpenAI-compatible API gateway for Antigravity (Cloud), llama.cpp (Local GGUF), 9Router/OpenRouter Free Combo, and optional Hermes Memory/Agent',
    version: '1.7.0',
    modules: {
      antigravity: {
        route_prefix: '/agy',
        description: 'Dedicated Antigravity endpoints (Live CLI models discovery)',
        endpoints: [
          'GET /agy/models',
          'GET /agy/v1/models',
          'POST /agy/api/chat',
          'POST /agy/v1/chat/completions',
        ],
      },
      llamacpp: {
        route_prefix: '/llama',
        description: 'Dedicated llama.cpp endpoints (Filesystem GGUF & high-speed router server)',
        endpoints: [
          'GET /llama/models',
          'GET /llama/v1/models',
          'GET /llama/status',
          'GET /llama/props',
          'GET /llama/slots',
          'POST /llama/api/chat',
          'POST /llama/v1/chat/completions',
          'POST /llama/v1/completions',
          'POST /llama/completion',
        ],
      },
      hermes: {
        route_prefix: '/hermes',
        description: 'Optional Hermes memory, conversation continuity, and agent provider persisted in Neon Postgres',
        endpoints: [
          'GET /hermes/status',
          'GET /hermes/config',
          'PUT /hermes/config',
          'PATCH /hermes/config',
          'POST /hermes/config/reset',
          'GET /hermes/memory',
          'POST /hermes/memory/sync',
          'PUT /hermes/memory',
          'GET /hermes/sessions',
          'GET /hermes/sessions/:id',
          'DELETE /hermes/sessions/:id',
          'POST /hermes/api/chat',
          'POST /hermes/v1/chat/completions',
        ],
      },
      router: {
        route_prefix: '/router',
        description: '9Router & OpenRouter live free models discovery and auto-synced free-combo routing',
        endpoints: [
          'GET /router/status',
          'GET /router/models',
          'GET /router/v1/models',
          'POST /router/sync',
          'POST /router/api/chat',
          'POST /router/v1/chat/completions',
        ],
      },
      unified_gateway: {
        route_prefix: '/',
        description: 'Unified smart gateway with dynamic multi-engine routing',
        endpoints: [
          'GET /docs',
          'GET /openapi.json',
          'GET /models',
          'GET /v1/models',
          'GET /api/models',
          'GET /api/config/hermes',
          'PUT /api/config/hermes',
          'POST /api/chat',
          'POST /v1/chat/completions',
          'POST /v1/completions',
          'POST /completion',
        ],
      },
    },
    auth_modes: {
      master_key: 'Grants access to all models (Antigravity, llama.cpp & Hermes)',
      agy_api_key: 'Restricted strictly to Antigravity (/agy and cloud models)',
      llama_api_key: 'Restricted strictly to llama.cpp (/llama and local models)',
    },
    engines: {
      antigravity: {
        status: 'available',
        discovery: 'dynamic_cli_detection',
      },
      llamacpp: {
        status: llamaServerUp ? 'server_connected' : 'cli_mode',
        discovery: 'filesystem_gguf_scan',
        local_files_detected: localGgufs.length,
      },
      hermes: {
        enabled: hermesCfg.enabled,
        memory_enabled: hermesCfg.memoryEnabled,
        provider_enabled: hermesCfg.hermesProviderEnabled,
      },
      router: {
        nine_router_connected: nineRouterUp,
        combo_name: getRouterComboName(),
        cached_models_count: routerStatus.cached_models_count,
        last_synced_at: routerStatus.last_sync?.synced_at || null,
      },
    },
    database: dbHealth,
  });
});

// GET /health — Health check
gatewayRouter.get('/health', async (c) => {
  const [llamaServerUp, nineRouterUp, dbHealth, hermesCfg] = await Promise.all([
    isLlamaServerReachable(),
    isNineRouterReachable(),
    checkDbHealth(),
    getRawHermesConfig(),
  ]);
  const routerStatus = getRouterSyncStatus();

  return c.json({
    service: 'er-ai-rest',
    status: 'ok',
    timestamp: new Date().toISOString(),
    providers: {
      agy: true,
      llamacpp_server: llamaServerUp,
      router: {
        nine_router_connected: nineRouterUp,
        combo_name: getRouterComboName(),
        combo_models_count: routerStatus.combo_models.length,
      },
      hermes: {
        enabled: hermesCfg.enabled,
        memory_enabled: hermesCfg.memoryEnabled,
        provider_enabled: hermesCfg.hermesProviderEnabled,
      },
    },
    database: dbHealth,
  });
});

// Convenience aliases for Hermes configuration: /api/config/hermes
gatewayRouter.get('/api/config/hermes', async (c) => {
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
  const fresh = c.req.query('fresh') === 'true';
  const [config, dbHealth] = await Promise.all([
    getHermesConfig(fresh),
    checkDbHealth(),
  ]);
  return c.json({ config, database: dbHealth });
});

async function handleApiHermesConfigUpdate(c: Context) {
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

gatewayRouter.put('/api/config/hermes', handleApiHermesConfigUpdate);
gatewayRouter.patch('/api/config/hermes', handleApiHermesConfigUpdate);

// GET /api/models — Comprehensive Dynamic Model Breakdown
gatewayRouter.get('/api/models', async (c) => {
  const fresh = c.req.query('fresh') === 'true';
  const scope = c.get('authScope');
  const allModels = await getAllAvailableModels(fresh);
  const models = allModels.filter((m) => isScopeAllowedForProvider(scope, m.provider));

  const agyCount = models.filter((m) => m.provider === 'agy').length;
  const llamaCount = models.filter((m) => m.provider === 'llamacpp').length;
  const routerCount = models.filter((m) => m.provider === 'router').length;
  const hermesCount = models.filter((m) => m.provider === 'hermes').length;

  return c.json({
    total: models.length,
    timestamp: new Date().toISOString(),
    auth_scope: scope,
    breakdown: {
      antigravity: { count: agyCount, source: 'agy_models_cli_live' },
      llamacpp: { count: llamaCount, source: 'local_gguf_and_server_discovery' },
      router: { count: routerCount, source: 'openrouter_and_9router_live_discovery' },
      hermes: { count: hermesCount, source: 'optional_hermes_agent' },
    },
    models,
  });
});

// GET /models — Unified Model list (filtered dynamically by auth scope)
gatewayRouter.get('/models', async (c) => {
  const fresh = c.req.query('fresh') === 'true';
  const scope = c.get('authScope');
  const allModels = await getAllAvailableModels(fresh);
  const models = allModels.filter((m) => isScopeAllowedForProvider(scope, m.provider));
  return c.json({ total: models.length, models });
});

// GET /v1/models — OpenAI-Compatible Models list
gatewayRouter.get('/v1/models', async (c) => {
  const fresh = c.req.query('fresh') === 'true';
  const scope = c.get('authScope');
  const allModels = await getAllAvailableModels(fresh);
  const models = allModels.filter((m) => isScopeAllowedForProvider(scope, m.provider));

  return c.json({
    object: 'list',
    data: models.map((m) => ({
      id: m.id,
      object: 'model',
      created: 1793568000,
      owned_by:
        m.provider === 'llamacpp'
          ? 'llama.cpp'
          : m.provider === 'hermes'
          ? 'hermes-agent'
          : m.provider === 'router'
          ? '9router'
          : 'google-antigravity',
      name: m.name,
      description: m.description,
      provider: m.provider,
    })),
  });
});

function resolveTargetProvider(
  scope: AuthScope,
  model?: string,
  provider?: string
): 'agy' | 'llamacpp' | 'hermes' | 'router' {
  if (isHermesTarget(model, provider) || scope === 'hermes') {
    return 'hermes';
  }
  if (isRouterTarget(model, provider) || scope === 'router') {
    return 'router';
  }
  if (isLlamaCppTarget(model, provider) || scope === 'llamacpp') {
    return 'llamacpp';
  }
  return 'agy';
}

// POST /api/chat — Unified Direct Chat API
gatewayRouter.post('/api/chat', async (c) => {
  const body = await c.req.json<ChatRequest>().catch(() => null);

  if (!body || !body.prompt) {
    return c.json({ error: 'Missing required field: prompt' }, 400);
  }

  const scope = c.get('authScope');
  const targetProvider = resolveTargetProvider(scope, body.model, body.provider);

  if (!isScopeAllowedForProvider(scope, targetProvider)) {
    return c.json(
      {
        error: {
          message: getForbiddenMessage(scope, targetProvider),
          type: 'permission_denied',
          code: 'forbidden_provider',
        },
      },
      403
    );
  }

  if (targetProvider === 'hermes') {
    const hermesCfg = await getRawHermesConfig();
    if (!hermesCfg.enabled || !hermesCfg.hermesProviderEnabled) {
      return c.json(
        {
          error: {
            message:
              'Hermes provider is disabled. Enable `enabled` and `hermes_provider_enabled` via PUT /hermes/config.',
            type: 'permission_denied',
            code: 'hermes_provider_disabled',
          },
        },
        403
      );
    }
  }

  const sessionId = resolveSessionId(c, body);
  const { memoryOverride, cacheOverride } = resolveHermesFlags(c, body);
  const prepared = await preparePromptWithHermesMemory({
    prompt: body.prompt,
    sessionId,
    memoryOverride,
  });

  const effectiveBody: ChatRequest = {
    ...body,
    prompt: prepared.effectivePrompt,
    conversation_id:
      targetProvider === 'hermes' ? sessionId : body.conversation_id,
  };

  const modelLabel =
    body.model ||
    (targetProvider === 'agy'
      ? 'gemini-3.8-flash-high'
      : targetProvider === 'hermes'
      ? 'hermes-agent'
      : 'local-gguf');

  if (body.stream) {
    return streamSSE(c, async (stream) => {
      const onDelta = async (delta: string) => {
        await stream.writeSSE({
          event: 'delta',
          data: JSON.stringify({ text: delta }),
        });
      };

      const onDone = async (result: any) => {
        await recordConversationTurn({
          sessionId,
          userMessage: body.prompt,
          assistantMessage: result.response || '',
          provider: targetProvider,
          model: modelLabel,
          memoryOverride,
        });
        await stream.writeSSE({
          event: 'done',
          data: JSON.stringify({
            ...result,
            memory_applied: prepared.memoryApplied,
          }),
        });
      };

      const onError = async (error: string) => {
        await stream.writeSSE({
          event: 'error',
          data: JSON.stringify({ error }),
        });
      };

      if (targetProvider === 'llamacpp') {
        await executeLlamaCppStream(effectiveBody, onDelta, onDone, onError);
      } else if (targetProvider === 'hermes') {
        await executeHermesStream(effectiveBody, onDelta, onDone, onError);
      } else if (targetProvider === 'router') {
        await executeRouterStream(effectiveBody, onDelta, onDone, onError);
      } else {
        await executeAgyStream(effectiveBody, onDelta, onDone, onError);
      }
    });
  }

  const cacheCfg = await isResponseCacheActive(cacheOverride);
  const cacheKey = cacheCfg.active
    ? makeResponseCacheKey({
        provider: targetProvider,
        model: modelLabel,
        prompt: prepared.effectivePrompt,
        sessionId,
      })
    : '';
  if (cacheCfg.active) {
    const hit = getCachedChatResponse(cacheKey);
    if (hit) {
      return c.json({ ...hit, memory_applied: prepared.memoryApplied });
    }
  }

  const result =
    targetProvider === 'llamacpp'
      ? await executeLlamaCpp(effectiveBody)
      : targetProvider === 'hermes'
      ? await executeHermes(effectiveBody)
      : targetProvider === 'router'
      ? await executeRouter(effectiveBody)
      : await executeAgy(effectiveBody);

  if (result.success && result.response) {
    if (cacheCfg.active) {
      setCachedChatResponse(cacheKey, result, cacheCfg.ttlSeconds);
    }
    await recordConversationTurn({
      sessionId,
      userMessage: body.prompt,
      assistantMessage: result.response,
      provider: targetProvider,
      model: modelLabel,
      memoryOverride,
    });
  }

  return c.json({ ...result, memory_applied: prepared.memoryApplied });
});

// POST /v1/chat/completions — Unified OpenAI-Compatible Chat Completions API
gatewayRouter.post('/v1/chat/completions', async (c) => {
  const body = await c.req.json<OpenAIChatRequest>().catch(() => null);

  if (!body || !body.messages || body.messages.length === 0) {
    return c.json({ error: 'Missing required field: messages' }, 400);
  }

  const scope = c.get('authScope');
  const targetProvider = resolveTargetProvider(scope, body.model, body.provider);

  if (!isScopeAllowedForProvider(scope, targetProvider)) {
    return c.json(
      {
        error: {
          message: getForbiddenMessage(scope, targetProvider),
          type: 'permission_denied',
          code: 'forbidden_provider',
        },
      },
      403
    );
  }

  if (targetProvider === 'hermes') {
    const hermesCfg = await getRawHermesConfig();
    if (!hermesCfg.enabled || !hermesCfg.hermesProviderEnabled) {
      return c.json(
        {
          error: {
            message:
              'Hermes provider is disabled. Enable `enabled` and `hermes_provider_enabled` via PUT /hermes/config.',
            type: 'permission_denied',
            code: 'hermes_provider_disabled',
          },
        },
        403
      );
    }
  }

  const sessionId = resolveSessionId(c, body);
  const { memoryOverride, cacheOverride } = resolveHermesFlags(c, body);
  const prepared = await prepareMessagesWithHermesMemory({
    messages: body.messages,
    sessionId,
    memoryOverride,
  });

  const lastUserMsg =
    [...body.messages].reverse().find((m) => m.role === 'user')?.content || '';

  // High-performance direct proxy for 9Router / OpenRouter free combo targets
  if (targetProvider === 'router') {
    if (prepared.memoryApplied) {
      body.messages = prepared.effectiveMessages;
    }
    const response = await forwardRouterChatCompletions(c, body);

    if (!body.stream && sessionId && response.ok && lastUserMsg) {
      try {
        const cloned = response.clone();
        const data = (await cloned.json()) as any;
        const assistantText =
          data?.choices?.[0]?.message?.content ||
          data?.choices?.[0]?.message?.reasoning_content ||
          '';
        if (assistantText) {
          await recordConversationTurn({
            sessionId,
            userMessage: lastUserMsg,
            assistantMessage: assistantText,
            provider: 'router',
            model: body.model || 'free-combo',
            memoryOverride,
          });
        }
      } catch {}
    }
    return response;
  }

  // High-performance direct proxy for llama.cpp targets
  if (targetProvider === 'llamacpp') {
    if (prepared.memoryApplied) {
      body.messages = prepared.effectiveMessages;
    }
    const response = await forwardLlamaChatCompletions(c, body);

    if (!body.stream && sessionId && response.ok && lastUserMsg) {
      try {
        const cloned = response.clone();
        const data = (await cloned.json()) as any;
        const assistantText =
          data?.choices?.[0]?.message?.content ||
          data?.choices?.[0]?.message?.reasoning_content ||
          '';
        if (assistantText) {
          await recordConversationTurn({
            sessionId,
            userMessage: lastUserMsg,
            assistantMessage: assistantText,
            provider: 'llamacpp',
            model: body.model || 'llamacpp',
            memoryOverride,
          });
        }
      } catch {}
    }
    return response;
  }

  const prompt = messagesToPrompt(prepared.effectiveMessages);
  const model =
    body.model ||
    (targetProvider === 'hermes' ? 'hermes-agent' : 'gemini-3.8-flash-high');
  const reqId = `chatcmpl-${randomUUID()}`;

  if (body.stream) {
    return streamSSE(c, async (stream) => {
      await stream.writeSSE({
        data: JSON.stringify(
          formatOpenAIChunk(reqId, model, '', null, 'assistant')
        ),
      });

      const onDelta = async (delta: string) => {
        await stream.writeSSE({
          data: JSON.stringify(formatOpenAIChunk(reqId, model, delta, null)),
        });
      };

      const onDone = async (result: any) => {
        await recordConversationTurn({
          sessionId,
          userMessage: lastUserMsg,
          assistantMessage: result?.response || '',
          provider: targetProvider,
          model,
          memoryOverride,
        });
        await stream.writeSSE({
          data: JSON.stringify(formatOpenAIChunk(reqId, model, '', 'stop')),
        });
        await stream.writeSSE({
          data: '[DONE]',
        });
      };

      const onError = async (error: string) => {
        await stream.writeSSE({
          data: JSON.stringify({
            error: {
              message: error,
              type: targetProvider === 'hermes' ? 'hermes_error' : 'agy_error',
            },
          }),
        });
        await stream.writeSSE({
          data: '[DONE]',
        });
      };

      const chatReq: ChatRequest = {
        prompt,
        messages: prepared.effectiveMessages,
        model,
        conversation_id: targetProvider === 'hermes' ? sessionId : undefined,
        stream: true,
        temperature: body.temperature,
        max_tokens: body.max_tokens,
      };

      if (targetProvider === 'hermes') {
        await executeHermesStream(chatReq, onDelta, onDone, onError);
      } else {
        await executeAgyStream(chatReq, onDelta, onDone, onError);
      }
    });
  }

  const cacheCfg = await isResponseCacheActive(cacheOverride);
  const cacheKey = cacheCfg.active
    ? makeResponseCacheKey({
        provider: targetProvider,
        model,
        prompt,
        sessionId,
      })
    : '';
  if (cacheCfg.active) {
    const hit = getCachedChatResponse(cacheKey);
    if (hit) {
      return c.json(formatOpenAIResponse(reqId, model, hit.response, hit.usage));
    }
  }

  const chatReq: ChatRequest = {
    prompt,
    messages: prepared.effectiveMessages,
    model,
    conversation_id: targetProvider === 'hermes' ? sessionId : undefined,
    stream: false,
    temperature: body.temperature,
    max_tokens: body.max_tokens,
  };

  const result =
    targetProvider === 'hermes'
      ? await executeHermes(chatReq)
      : await executeAgy(chatReq);

  if (!result.success && result.error) {
    return c.json(
      {
        error: {
          message: result.error,
          type: targetProvider === 'hermes' ? 'hermes_error' : 'agy_error',
        },
      },
      500
    );
  }

  if (cacheCfg.active) {
    setCachedChatResponse(cacheKey, result, cacheCfg.ttlSeconds);
  }
  await recordConversationTurn({
    sessionId,
    userMessage: lastUserMsg,
    assistantMessage: result.response,
    provider: targetProvider,
    model,
    memoryOverride,
  });

  return c.json(
    formatOpenAIResponse(reqId, model, result.response, result.usage)
  );
});

// POST /v1/completions — Unified OpenAI-Compatible Text Completions API
gatewayRouter.post('/v1/completions', async (c) => {
  const body = await c.req.json<OpenAICompletionRequest>().catch(() => null);

  if (!body || (body.prompt === undefined && body.prompt === null)) {
    return c.json({ error: 'Missing required field: prompt' }, 400);
  }

  const scope = c.get('authScope');
  const isLlama = isLlamaCppTarget(body.model, body.provider) || scope === 'llamacpp';
  const targetProvider: 'agy' | 'llamacpp' = isLlama ? 'llamacpp' : 'agy';

  if (!isScopeAllowedForProvider(scope, targetProvider)) {
    return c.json(
      {
        error: {
          message: getForbiddenMessage(scope, targetProvider),
          type: 'permission_denied',
          code: 'forbidden_provider',
        },
      },
      403
    );
  }

  // Fast direct proxy for llama.cpp targets
  if (isLlama) {
    return forwardLlamaCompletions(c, body);
  }

  // Antigravity (Cloud) routing for text completions
  const promptText = Array.isArray(body.prompt)
    ? body.prompt.join('\n')
    : String(body.prompt);
  const model = body.model || 'gemini-3.8-flash-high';
  const reqId = `cmpl-${randomUUID()}`;

  if (body.stream) {
    return streamSSE(c, async (stream) => {
      const onDelta = async (delta: string) => {
        await stream.writeSSE({
          data: JSON.stringify(formatOpenAICompletionChunk(reqId, model, delta, null)),
        });
      };

      const onDone = async () => {
        await stream.writeSSE({
          data: JSON.stringify(formatOpenAICompletionChunk(reqId, model, '', 'stop')),
        });
        await stream.writeSSE({
          data: '[DONE]',
        });
      };

      const onError = async (error: string) => {
        await stream.writeSSE({
          data: JSON.stringify({
            error: { message: error, type: 'agy_error' },
          }),
        });
        await stream.writeSSE({
          data: '[DONE]',
        });
      };

      const chatReq: ChatRequest = {
        prompt: promptText,
        model,
        stream: true,
        temperature: body.temperature,
        max_tokens: body.max_tokens,
      };

      await executeAgyStream(chatReq, onDelta, onDone, onError);
    });
  }

  const chatReq: ChatRequest = {
    prompt: promptText,
    model,
    stream: false,
    temperature: body.temperature,
    max_tokens: body.max_tokens,
  };

  const result = await executeAgy(chatReq);

  if (!result.success && result.error) {
    return c.json(
      {
        error: {
          message: result.error,
          type: 'agy_error',
        },
      },
      500
    );
  }

  return c.json(
    formatOpenAICompletionResponse(reqId, model, result.response, result.usage)
  );
});

// POST /completion — Native llama.cpp completion endpoint
gatewayRouter.post('/completion', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body) {
    return c.json({ error: 'Missing request body' }, 400);
  }
  return forwardLlamaNativeCompletion(c, body);
});
