import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { getForbiddenMessage, isScopeAllowedForProvider } from '../auth.js';
import {
  getCachedChatResponse,
  isResponseCacheActive,
  makeResponseCacheKey,
  prepareMessagesWithHermesMemory,
  preparePromptWithHermesMemory,
  recordConversationTurn,
  resolveHermesFlags,
  resolveSessionId,
  setCachedChatResponse,
} from '../hermes.js';
import {
  executeRouter,
  executeRouterStream,
  fetchRouterDynamicModels,
  forwardRouterChatCompletions,
  getNineRouterBaseUrl,
  getRouterComboName,
  getRouterSyncStatus,
  isNineRouterReachable,
  syncRouterFreeCombo,
} from '../router9.js';
import type { AuthScope, ChatRequest, OpenAIChatRequest } from '../types.js';

type Env = {
  Variables: {
    authScope: AuthScope;
  };
};

export const router9Router = new Hono<Env>();

router9Router.use('*', async (c, next) => {
  const scope = c.get('authScope');
  if (!isScopeAllowedForProvider(scope, 'router')) {
    return c.json(
      {
        error: {
          message: getForbiddenMessage(scope, 'router'),
          type: 'permission_denied',
          code: 'forbidden_provider',
        },
      },
      403
    );
  }
  return next();
});

// GET /router/status — 9Router reachability & free-combo sync status
router9Router.get('/status', async (c) => {
  const [reachable, syncState] = await Promise.all([
    isNineRouterReachable(),
    Promise.resolve(getRouterSyncStatus()),
  ]);

  return c.json({
    status: reachable ? 'connected' : 'fallback_ready',
    nine_router_reachable: reachable,
    nine_router_base_url: getNineRouterBaseUrl(),
    combo_name: getRouterComboName(),
    ...syncState,
  });
});

// GET /router/models — Discovered free models & combo
router9Router.get('/models', async (c) => {
  const fresh = c.req.query('fresh') === 'true';
  const models = await fetchRouterDynamicModels(fresh);
  return c.json({
    total: models.length,
    source: 'openrouter_and_9router_live_discovery',
    models,
  });
});

// GET /router/v1/models — OpenAI-compatible free models & combo
router9Router.get('/v1/models', async (c) => {
  const fresh = c.req.query('fresh') === 'true';
  const models = await fetchRouterDynamicModels(fresh);
  return c.json({
    object: 'list',
    data: models.map((m) => ({
      id: m.id,
      object: 'model',
      created: 1793568000,
      owned_by: '9router',
      name: m.name,
      description: m.description,
      provider: 'router',
    })),
  });
});

// POST /router/sync — Force live refresh from OpenRouter + 9Router & sync combo
router9Router.post('/sync', async (c) => {
  const summary = await syncRouterFreeCombo(true);
  return c.json({
    success: !summary.error,
    ...summary,
  });
});

// POST /router/api/chat — Native chat routed through 9Router / OpenRouter free combo
router9Router.post('/api/chat', async (c) => {
  const body = await c.req.json<ChatRequest>().catch(() => null);
  if (!body || !body.prompt) {
    return c.json({ error: 'Missing required field: prompt' }, 400);
  }

  const sessionId = resolveSessionId(c, body);
  const { memoryOverride, cacheOverride } = resolveHermesFlags(c, body);
  const prepared = await preparePromptWithHermesMemory({
    prompt: body.prompt,
    sessionId,
    memoryOverride,
  });

  const model = body.model || 'free-combo';
  const chatReq: ChatRequest = {
    ...body,
    model,
    prompt: prepared.effectivePrompt,
    provider: 'router',
  };

  if (chatReq.stream) {
    return streamSSE(c, async (stream) => {
      await executeRouterStream(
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
            assistantMessage: result.response || '',
            provider: 'router',
            model,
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

  const cacheCfg = await isResponseCacheActive(cacheOverride);
  const cacheKey = cacheCfg.active
    ? makeResponseCacheKey({
        provider: 'router',
        model,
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

  const result = await executeRouter(chatReq);
  if (result.success && result.response) {
    if (cacheCfg.active) {
      setCachedChatResponse(cacheKey, result, cacheCfg.ttlSeconds);
    }
    await recordConversationTurn({
      sessionId,
      userMessage: body.prompt,
      assistantMessage: result.response,
      provider: 'router',
      model,
      memoryOverride,
    });
  }

  return c.json({ ...result, memory_applied: prepared.memoryApplied });
});

// POST /router/v1/chat/completions — Direct OpenAI proxy to 9Router / OpenRouter free combo
router9Router.post('/v1/chat/completions', async (c) => {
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

  if (prepared.memoryApplied) {
    body.messages = prepared.effectiveMessages;
  }
  if (!body.model) {
    body.model = 'free-combo';
  }

  const lastUserMsg =
    [...body.messages].reverse().find((m) => m.role === 'user')?.content || '';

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
});
