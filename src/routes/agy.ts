import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { randomUUID } from 'node:crypto';
import {
  executeAgy,
  executeAgyStream,
  fetchAgyDynamicModels,
} from '../agy.js';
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
  formatOpenAIChunk,
  formatOpenAIResponse,
  messagesToPrompt,
} from '../openai.js';
import type { AuthScope, ChatRequest, OpenAIChatRequest } from '../types.js';

type Env = {
  Variables: {
    authScope: AuthScope;
  };
};

export const agyRouter = new Hono<Env>();

// Check auth scope specifically for Antigravity provider
agyRouter.use('*', async (c, next) => {
  const scope = c.get('authScope');
  if (!isScopeAllowedForProvider(scope, 'agy')) {
    return c.json(
      {
        error: {
          message: getForbiddenMessage(scope, 'agy'),
          type: 'permission_denied',
          code: 'forbidden_provider',
        },
      },
      403
    );
  }
  return next();
});

// GET /agy/models (Dynamic query from CLI)
agyRouter.get('/models', async (c) => {
  const fresh = c.req.query('fresh') === 'true';
  const models = await fetchAgyDynamicModels(fresh);
  return c.json({
    total: models.length,
    source: 'antigravity_cli_live_discovery',
    models,
  });
});

// GET /agy/v1/models (OpenAI format, dynamic)
agyRouter.get('/v1/models', async (c) => {
  const fresh = c.req.query('fresh') === 'true';
  const models = await fetchAgyDynamicModels(fresh);
  return c.json({
    object: 'list',
    data: models.map((m) => ({
      id: m.id,
      object: 'model',
      created: 1793568000,
      owned_by: 'google-antigravity',
      name: m.name,
      description: m.description,
      provider: 'agy',
    })),
  });
});

// POST /agy/api/chat
agyRouter.post('/api/chat', async (c) => {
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

  const model = body.model || 'gemini-3.8-flash-high';
  const chatReq: ChatRequest = {
    ...body,
    prompt: prepared.effectivePrompt,
    conversation_id: body.conversation_id,
    provider: 'agy',
  };

  if (chatReq.stream) {
    return streamSSE(c, async (stream) => {
      await executeAgyStream(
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
            provider: 'agy',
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
        provider: 'agy',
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

  const result = await executeAgy(chatReq);
  if (result.success && result.response) {
    if (cacheCfg.active) {
      setCachedChatResponse(cacheKey, result, cacheCfg.ttlSeconds);
    }
    await recordConversationTurn({
      sessionId,
      userMessage: body.prompt,
      assistantMessage: result.response,
      provider: 'agy',
      model,
      memoryOverride,
    });
  }
  return c.json({ ...result, memory_applied: prepared.memoryApplied });
});

// POST /agy/v1/chat/completions
agyRouter.post('/v1/chat/completions', async (c) => {
  const body = await c.req.json<OpenAIChatRequest>().catch(() => null);

  if (!body || !body.messages || body.messages.length === 0) {
    return c.json({ error: 'Missing required field: messages' }, 400);
  }

  const sessionId = resolveSessionId(c, body);
  const { memoryOverride, cacheOverride } = resolveHermesFlags(c, body);
  const prepared = await prepareMessagesWithHermesMemory({
    messages: body.messages,
    sessionId,
    memoryOverride,
  });

  const prompt = messagesToPrompt(prepared.effectiveMessages);
  const model = body.model || 'gemini-3.8-flash-high';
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

      await executeAgyStream(
        { prompt, model, stream: true },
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
            provider: 'agy',
            model,
            memoryOverride,
          });
          await stream.writeSSE({
            data: JSON.stringify(formatOpenAIChunk(reqId, model, '', 'stop')),
          });
          await stream.writeSSE({
            data: '[DONE]',
          });
        },
        async (error) => {
          await stream.writeSSE({
            data: JSON.stringify({
              error: { message: error, type: 'internal_error' },
            }),
          });
          await stream.writeSSE({
            data: '[DONE]',
          });
        }
      );
    });
  }

  const cacheCfg = await isResponseCacheActive(cacheOverride);
  const cacheKey = cacheCfg.active
    ? makeResponseCacheKey({
        provider: 'agy',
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

  const result = await executeAgy({ prompt, model, stream: false });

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

  if (cacheCfg.active) {
    setCachedChatResponse(cacheKey, result, cacheCfg.ttlSeconds);
  }
  await recordConversationTurn({
    sessionId,
    userMessage: lastUserMsg,
    assistantMessage: result.response,
    provider: 'agy',
    model,
    memoryOverride,
  });

  return c.json(
    formatOpenAIResponse(reqId, model, result.response, result.usage)
  );
});
