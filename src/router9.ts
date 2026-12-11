import { existsSync } from 'node:fs';
import type { Context } from 'hono';
import type { ChatRequest, ChatResponse, ModelInfo } from './types.js';

const MIN_CONTEXT_LENGTH = 64_000;
const DEFAULT_SYNC_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const FETCH_TIMEOUT_MS = 15_000;

const TARGET_PROVIDERS = ['openrouter', 'cf', 'nvidia', 'oc', 'gemini'] as const;
const ROUTER_PREFIXES = ['router/', 'openrouter/', 'cf/', 'nvidia/', 'oc/', 'gemini/'];

const EXCLUDED_SUBSTRINGS = [
  'embed',
  'rerank',
  'guard',
  'moderation',
  'tts',
  'stt',
  'whisper',
  'asr',
  'nvclip',
  'parakeet',
  'riva-translate',
  'imagen',
  'dall-e',
  'flux',
  'veo-',
  'sora-',
  'seedance',
  'clef',
  'clairic',
  'jev-',
];

const KNOWN_NO_TOOLS = new Set([
  'nvidia/nvidia/nemotron-3.5-lightning-30b-a3b',
  'nvidia/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
  'nvidia/nvidia/riva-translate-4b-instruct-v2',
  'nvidia/meta/llama-guard-4-12b',
  'nvidia/minimaxai/minimax-m2.7',
  'nvidia/minimaxai/minimax-m3',
  'nvidia/z-ai/glm-5.2',
]);

const NVIDIA_UPSTREAM_PREFIXED = new Set([
  'nemotron-3.5-lightning-30b-a3b',
  'nemotron-3.5-bolt-e4b',
  'nemotron-3-nano-omni-30b-a3b-reasoning',
  'nemotron-3-ultra-550b-a55b',
  'riva-translate-4b-instruct-v2',
]);

export interface OpenRouterFreeModel {
  id: string;
  name: string;
  contextLength: number;
  vision: boolean;
  reasoning: boolean;
}

export interface RouterSyncSummary {
  synced_at: string;
  nine_router_reachable: boolean;
  nine_router_base_url: string;
  combo_name: string;
  openrouter_free_count: number;
  combo_models_count: number;
  db_synced: boolean;
  combo_verified: boolean;
  error?: string;
}

export function getNineRouterBaseUrl(): string {
  return (process.env.NINE_ROUTER_BASE_URL?.trim() || 'http://127.0.0.1:20128/v1').replace(/\/+$/, '');
}

export function getNineRouterApiKey(): string {
  return process.env.NINE_ROUTER_API_KEY?.trim() || '';
}

export function getNineRouterDbPath(): string {
  return process.env.NINE_ROUTER_DB_PATH?.trim() || '';
}

export function getRouterComboName(): string {
  return process.env.ROUTER_COMBO_NAME?.trim() || 'vps-home-hermes-combo';
}

export function getOpenRouterModelsUrl(): string {
  return process.env.OPENROUTER_MODELS_URL?.trim() || 'https://openrouter.ai/api/v1/models';
}

export function getOpenRouterApiKey(): string {
  return process.env.OPENROUTER_API_KEY?.trim() || '';
}

function getSyncIntervalMs(): number {
  const raw = Number(process.env.ROUTER_SYNC_INTERVAL_MS);
  if (Number.isFinite(raw) && raw >= 60_000) return raw;
  return DEFAULT_SYNC_TTL_MS;
}

function isExcludedModelId(modelId: string): boolean {
  if (modelId.startsWith('~') || modelId.includes('/~')) return true;
  const low = modelId.toLowerCase();
  return EXCLUDED_SUBSTRINGS.some((tok) => low.includes(tok));
}

function normalizeComboModelId(rawId: string): string {
  if (rawId.startsWith('nvidia/')) {
    const rest = rawId.slice('nvidia/'.length);
    if (!rest.includes('/') && NVIDIA_UPSTREAM_PREFIXED.has(rest)) {
      return `nvidia/nvidia/${rest}`;
    }
  }
  return rawId;
}

async function fetchJsonWithTimeout(url: string, headers: Record<string, string> = {}, timeoutMs = FETCH_TIMEOUT_MS): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'er-ai-rest/router-sync',
        ...headers,
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${url}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

let cachedRouterModels: ModelInfo[] = [];
let cachedComboModels: string[] = [];
let cachedOpenRouterFree: OpenRouterFreeModel[] = [];
let lastSyncAt = 0;
let inFlightSync: Promise<RouterSyncSummary> | null = null;
let lastSyncSummary: RouterSyncSummary | null = null;
let autoSyncTimer: ReturnType<typeof setInterval> | null = null;

export async function isNineRouterReachable(): Promise<boolean> {
  const baseUrl = getNineRouterBaseUrl();
  try {
    const headers: Record<string, string> = {};
    const apiKey = getNineRouterApiKey();
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
    await fetchJsonWithTimeout(`${baseUrl}/models`, headers, 2500);
    return true;
  } catch {
    return false;
  }
}

export async function fetchLiveOpenRouterFreeModels(): Promise<OpenRouterFreeModel[]> {
  const url = getOpenRouterModelsUrl();
  const payload = await fetchJsonWithTimeout(url);
  const rawList: any[] = Array.isArray(payload?.data) ? payload.data : [];
  const results: OpenRouterFreeModel[] = [];

  for (const m of rawList) {
    const id = String(m?.id || '').trim();
    if (!id) continue;
    if (!id.endsWith(':free') && id !== 'openrouter/free') continue;
    const ctx = Number(m?.context_length || 0);
    if (ctx < MIN_CONTEXT_LENGTH) continue;
    const params: string[] = Array.isArray(m?.supported_parameters) ? m.supported_parameters : [];
    if (!params.includes('tools')) continue;
    if (isExcludedModelId(id)) continue;

    const modalities: string[] = Array.isArray(m?.architecture?.input_modalities)
      ? m.architecture.input_modalities
      : [];
    results.push({
      id,
      name: String(m?.name || id),
      contextLength: ctx,
      vision: modalities.includes('image'),
      reasoning: params.includes('reasoning'),
    });
  }

  return results;
}

async function fetchNineRouterRawModels(): Promise<any[] | null> {
  const baseUrl = getNineRouterBaseUrl();
  const headers: Record<string, string> = {};
  const apiKey = getNineRouterApiKey();
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
  try {
    const payload = await fetchJsonWithTimeout(`${baseUrl}/models`, headers, 5000);
    return Array.isArray(payload?.data) ? payload.data : [];
  } catch {
    return null;
  }
}

function buildComboCandidateList(
  nineModels: any[] | null,
  openRouterFree: OpenRouterFreeModel[]
): string[] {
  const orMeta = new Map(openRouterFree.map((m) => [m.id, m]));
  const providerRank = new Map<string, number>(TARGET_PROVIDERS.map((p, idx) => [p, idx]));
  const candidates: Array<{ key: [number, number, number, number, string]; id: string }> = [];
  const seen = new Set<string>();

  if (nineModels && nineModels.length > 0) {
    for (const m of nineModels) {
      const id = String(m?.id || '').trim();
      const owned = String(m?.owned_by || '').trim();
      if (!id || !providerRank.has(owned)) continue;

      if (owned === 'openrouter') {
        const sub = id.slice('openrouter/'.length);
        if (!sub.endsWith(':free') && sub !== 'openrouter/free') continue;
      }

      const caps = m?.capabilities || {};
      let ctx = Number(m?.context_length || caps?.contextWindow || 0);
      if (owned === 'openrouter') {
        const sub = id.slice('openrouter/'.length);
        ctx = Math.max(ctx, orMeta.get(sub)?.contextLength || 0);
      }

      if (ctx < MIN_CONTEXT_LENGTH) continue;
      if (caps?.tools !== true) continue;

      const normId = normalizeComboModelId(id);
      if (isExcludedModelId(normId) || KNOWN_NO_TOOLS.has(normId) || seen.has(normId)) {
        continue;
      }
      seen.add(normId);

      const isAutoRouter = normId === 'openrouter/openrouter/free' ? 0 : 1;
      const reasoningRank = caps?.reasoning ? 0 : 1;
      candidates.push({
        key: [providerRank.get(owned) ?? 99, isAutoRouter, reasoningRank, -ctx, normId],
        id: normId,
      });
    }
  } else {
    for (const m of openRouterFree) {
      const normId = `openrouter/${m.id}`;
      if (seen.has(normId)) continue;
      seen.add(normId);
      const isAutoRouter = m.id === 'openrouter/free' ? 0 : 1;
      const reasoningRank = m.reasoning ? 0 : 1;
      candidates.push({
        key: [0, isAutoRouter, reasoningRank, -m.contextLength, normId],
        id: normId,
      });
    }
  }

  candidates.sort((a, b) => {
    for (let i = 0; i < 4; i++) {
      if (a.key[i] !== b.key[i]) return (a.key[i] as number) - (b.key[i] as number);
    }
    return a.key[4].localeCompare(b.key[4]);
  });

  return candidates.map((c) => c.id);
}

async function syncToNineRouterDb(
  openRouterFree: OpenRouterFreeModel[],
  comboName: string
): Promise<{ dbSynced: boolean; comboVerified: boolean; comboModelsCount: number }> {
  const dbPath = getNineRouterDbPath();
  if (!dbPath || !existsSync(dbPath) || openRouterFree.length === 0) {
    return { dbSynced: false, comboVerified: false, comboModelsCount: 0 };
  }

  const sqlite = await import('node:sqlite');
  const db = new sqlite.DatabaseSync(dbPath);
  try {
    const existingRows = db
      .prepare('SELECT key FROM kv WHERE scope = ?')
      .all('customModels') as Array<{ key: string }>;

    db.exec('BEGIN');
    try {
      const delStmt = db.prepare('DELETE FROM kv WHERE scope = ? AND key = ?');
      for (const row of existingRows) {
        if (
          row.key.startsWith('openrouter|') &&
          (row.key.endsWith(':free|llm') || row.key === 'openrouter|openrouter/free|llm')
        ) {
          delStmt.run('customModels', row.key);
        }
      }

      const insStmt = db.prepare(
        'INSERT OR REPLACE INTO kv(scope, key, value) VALUES(?, ?, ?)'
      );
      for (const m of openRouterFree) {
        const key = `openrouter|${m.id}|llm`;
        const val = JSON.stringify({
          providerAlias: 'openrouter',
          id: m.id,
          type: 'llm',
          name: m.name,
          caps: {
            vision: m.vision,
            reasoning: m.reasoning,
          },
        });
        insStmt.run('customModels', key, val);
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    // Re-fetch 9Router models after customModels sync so openrouter/* appear
    const nineModels = await fetchNineRouterRawModels();
    const comboModels = buildComboCandidateList(nineModels, openRouterFree);
    if (comboModels.length === 0) {
      return { dbSynced: true, comboVerified: false, comboModelsCount: 0 };
    }

    const comboRow = db
      .prepare('SELECT id, models FROM combos WHERE name = ?')
      .get(comboName) as { id: string; models: string } | undefined;
    if (!comboRow) {
      return { dbSynced: true, comboVerified: false, comboModelsCount: comboModels.length };
    }

    const nowIso = new Date().toISOString();
    db.prepare('UPDATE combos SET models = ?, updatedAt = ? WHERE name = ?').run(
      JSON.stringify(comboModels),
      nowIso,
      comboName
    );

    const verifyModels = await fetchNineRouterRawModels();
    const comboEntry = verifyModels?.find((m: any) => m?.id === comboName);
    const vCtx = Number(comboEntry?.context_length || 0);
    const vTools = comboEntry?.capabilities?.tools;
    if (!comboEntry || vCtx < MIN_CONTEXT_LENGTH || vTools !== true) {
      db.prepare('UPDATE combos SET models = ?, updatedAt = ? WHERE name = ?').run(
        comboRow.models,
        nowIso,
        comboName
      );
      return { dbSynced: true, comboVerified: false, comboModelsCount: comboModels.length };
    }

    return { dbSynced: true, comboVerified: true, comboModelsCount: comboModels.length };
  } finally {
    db.close();
  }
}

export async function syncRouterFreeCombo(forceFresh = false): Promise<RouterSyncSummary> {
  const now = Date.now();
  const ttl = getSyncIntervalMs();
  if (!forceFresh && lastSyncSummary && now - lastSyncAt < ttl && cachedRouterModels.length > 0) {
    return lastSyncSummary;
  }

  if (inFlightSync && !forceFresh) {
    return inFlightSync;
  }

  const run = async (): Promise<RouterSyncSummary> => {
    const baseUrl = getNineRouterBaseUrl();
    const comboName = getRouterComboName();
    let openRouterFree: OpenRouterFreeModel[] = cachedOpenRouterFree;
    let errorMsg: string | undefined;

    try {
      const liveOr = await fetchLiveOpenRouterFreeModels();
      if (liveOr.length > 0) {
        openRouterFree = liveOr;
        cachedOpenRouterFree = liveOr;
      }
    } catch (err: any) {
      errorMsg = `OpenRouter fetch failed: ${err?.message || String(err)}`;
    }

    let dbSynced = false;
    let comboVerified = false;
    try {
      const dbRes = await syncToNineRouterDb(openRouterFree, comboName);
      dbSynced = dbRes.dbSynced;
      comboVerified = dbRes.comboVerified;
    } catch (err: any) {
      errorMsg = errorMsg
        ? `${errorMsg}; DB sync failed: ${err?.message || String(err)}`
        : `DB sync failed: ${err?.message || String(err)}`;
    }

    const nineModels = await fetchNineRouterRawModels();
    const nineReachable = nineModels !== null;
    const comboModels = buildComboCandidateList(nineModels, openRouterFree);
    cachedComboModels = comboModels;

    const modelInfos: ModelInfo[] = [];
    const seenIds = new Set<string>();

    const addInfo = (info: ModelInfo) => {
      if (seenIds.has(info.id)) return;
      seenIds.add(info.id);
      modelInfos.push(info);
    };

    addInfo({
      id: 'free-combo',
      name: `Free Models Auto Combo (${comboModels.length} models)`,
      provider: 'router',
      description: `Auto-synced fallback combo across OpenRouter :free + active 9Router providers (>=64k ctx, tools=true)`,
    });

    if (nineModels) {
      for (const m of nineModels) {
        const id = String(m?.id || '').trim();
        if (!id) continue;
        if (m?.owned_by === 'combo') {
          addInfo({
            id,
            name: `${id} (9Router Combo)`,
            provider: 'router',
            description: `9Router combo (${m?.context_length || 'unknown'} ctx)`,
          });
        }
      }
    }

    for (const id of comboModels) {
      const orMatch = id.startsWith('openrouter/')
        ? openRouterFree.find((o) => `openrouter/${o.id}` === id)
        : undefined;
      addInfo({
        id,
        name: orMatch ? `${orMatch.name} (OpenRouter Free)` : `${id} (9Router)`,
        provider: 'router',
        description: orMatch
          ? `Live OpenRouter free model (${orMatch.contextLength} ctx, tools)`
          : `Active 9Router model (>=64k ctx, tools)`,
      });
    }

    cachedRouterModels = modelInfos;
    lastSyncAt = Date.now();

    const summary: RouterSyncSummary = {
      synced_at: new Date(lastSyncAt).toISOString(),
      nine_router_reachable: nineReachable,
      nine_router_base_url: baseUrl,
      combo_name: comboName,
      openrouter_free_count: openRouterFree.length,
      combo_models_count: comboModels.length,
      db_synced: dbSynced,
      combo_verified: comboVerified,
      ...(errorMsg ? { error: errorMsg } : {}),
    };
    lastSyncSummary = summary;
    return summary;
  };

  inFlightSync = run().finally(() => {
    inFlightSync = null;
  });

  return inFlightSync;
}

export async function fetchRouterDynamicModels(forceFresh = false): Promise<ModelInfo[]> {
  await syncRouterFreeCombo(forceFresh);
  return cachedRouterModels;
}

export function getRouterSyncStatus(): {
  last_sync: RouterSyncSummary | null;
  cached_models_count: number;
  combo_models: string[];
} {
  return {
    last_sync: lastSyncSummary,
    cached_models_count: cachedRouterModels.length,
    combo_models: cachedComboModels,
  };
}

export function startRouterAutoSync(): void {
  syncRouterFreeCombo(false).catch(() => {});
  if (autoSyncTimer) return;
  autoSyncTimer = setInterval(() => {
    syncRouterFreeCombo(true).catch(() => {});
  }, getSyncIntervalMs());
  if (typeof autoSyncTimer.unref === 'function') {
    autoSyncTimer.unref();
  }
}

export function isRouterTarget(model?: string, provider?: string): boolean {
  if (provider === 'router') return true;
  if (!model) return false;
  const trimmed = model.trim();
  const low = trimmed.toLowerCase();
  const comboName = getRouterComboName().toLowerCase();
  if (low === 'free-combo' || low === 'auto-free' || low === comboName) {
    return true;
  }
  if (ROUTER_PREFIXES.some((p) => low.startsWith(p))) {
    return true;
  }
  return cachedRouterModels.some((m) => m.id.toLowerCase() === low);
}

async function resolveUpstreamModels(requestedModel?: string): Promise<string[]> {
  if (cachedRouterModels.length === 0) {
    await syncRouterFreeCombo(false).catch(() => {});
  }
  const comboName = getRouterComboName();
  const raw = (requestedModel || 'free-combo').trim();
  const low = raw.toLowerCase();

  if (low === 'free-combo' || low === 'auto-free' || low === 'router/free-combo' || low === 'router/auto') {
    const hasNamedCombo = cachedRouterModels.some((m) => m.id === comboName);
    const list: string[] = [];
    if (hasNamedCombo) list.push(comboName);
    for (const m of cachedComboModels) {
      if (!list.includes(m)) list.push(m);
    }
    return list.length > 0 ? list : [comboName];
  }

  if (low.startsWith('router/')) {
    return [normalizeComboModelId(raw.slice('router/'.length))];
  }

  return [normalizeComboModelId(raw)];
}

async function postUpstreamChat(
  url: string,
  apiKey: string,
  payload: Record<string, any>
): Promise<Response> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers['Authorization'] = `Bearer ${apiKey}`;
  }
  if (url.includes('openrouter.ai')) {
    headers['HTTP-Referer'] = 'https://er-ai-api.mooo.com';
    headers['X-Title'] = 'Er AI Rest';
  }
  return fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
}

async function sendToRouterUpstream(body: Record<string, any>): Promise<Response> {
  const candidates = await resolveUpstreamModels(body.model);
  const nineBase = getNineRouterBaseUrl();
  const nineKey = getNineRouterApiKey();
  const orKey = getOpenRouterApiKey();

  let lastRes: Response | null = null;
  let lastErr: any = null;
  let skipNineRouter = false;

  for (const modelId of candidates) {
    // 1. Try via 9Router first (unless 9Router already failed with network/auth error)
    if (!skipNineRouter) {
      try {
        const res = await postUpstreamChat(`${nineBase}/chat/completions`, nineKey, {
          ...body,
          model: modelId,
        });
        if (res.ok) return res;
        lastRes = res;
        if (res.status === 401 || res.status === 403) {
          skipNineRouter = true;
        }
      } catch (err) {
        lastErr = err;
        skipNineRouter = true;
      }
    }

    // 2. Direct OpenRouter fallback if configured and model is openrouter/*
    if (orKey && modelId.startsWith('openrouter/')) {
      try {
        const orModel = modelId.slice('openrouter/'.length);
        const res = await postUpstreamChat('https://openrouter.ai/api/v1/chat/completions', orKey, {
          ...body,
          model: orModel,
        });
        if (res.ok) return res;
        lastRes = res;
      } catch (err) {
        lastErr = err;
      }
    }
  }

  if (lastRes) return lastRes;
  throw lastErr || new Error('No reachable 9Router or OpenRouter upstream');
}

export async function forwardRouterChatCompletions(
  c: Context,
  body: Record<string, any>
): Promise<Response> {
  try {
    const res = await sendToRouterUpstream(body);

    if (body.stream && res.ok && res.body) {
      return new Response(res.body, {
        status: res.status,
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
          'Access-Control-Allow-Origin': '*',
        },
      });
    }

    const text = await res.text();
    try {
      return c.json(JSON.parse(text), res.status as any);
    } catch {
      return c.text(text, res.status as any);
    }
  } catch (err: any) {
    return c.json(
      {
        error: {
          message: `Failed to reach 9Router/OpenRouter upstream: ${err?.message || String(err)}`,
          type: 'router_connection_error',
          code: 'router_upstream_unreachable',
        },
      },
      502
    );
  }
}

export async function executeRouter(req: ChatRequest): Promise<ChatResponse> {
  const startTime = Date.now();
  const payload: Record<string, any> = {
    model: req.model || 'free-combo',
    messages:
      req.messages && req.messages.length > 0
        ? req.messages
        : [{ role: 'user', content: req.prompt }],
    stream: false,
    ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
    ...(req.max_tokens !== undefined ? { max_tokens: req.max_tokens } : {}),
  };

  try {
    const res = await sendToRouterUpstream(payload);
    const data = (await res.json()) as any;
    if (!res.ok) {
      return {
        success: false,
        response: '',
        error: data?.error?.message || `Router upstream error (${res.status})`,
        provider: 'router',
      };
    }

    return {
      success: true,
      conversation_id: req.conversation_id,
      response: data?.choices?.[0]?.message?.content || '',
      duration_seconds: (Date.now() - startTime) / 1000,
      usage: data?.usage
        ? {
            input_tokens: data.usage.prompt_tokens || 0,
            output_tokens: data.usage.completion_tokens || 0,
            total_tokens: data.usage.total_tokens || 0,
          }
        : undefined,
      provider: 'router',
    };
  } catch (err: any) {
    return {
      success: false,
      response: '',
      error: `Failed to reach router upstream: ${err?.message || String(err)}`,
      provider: 'router',
    };
  }
}

export async function executeRouterStream(
  req: ChatRequest,
  onDelta: (text: string) => void | Promise<void>,
  onComplete: (result: ChatResponse) => void | Promise<void>,
  onError: (error: string) => void | Promise<void>
): Promise<void> {
  const startTime = Date.now();
  const payload: Record<string, any> = {
    model: req.model || 'free-combo',
    messages:
      req.messages && req.messages.length > 0
        ? req.messages
        : [{ role: 'user', content: req.prompt }],
    stream: true,
    ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
    ...(req.max_tokens !== undefined ? { max_tokens: req.max_tokens } : {}),
  };

  try {
    const res = await sendToRouterUpstream(payload);
    if (!res.ok || !res.body) {
      const errText = await res.text().catch(() => '');
      await onError(errText || `Router upstream stream error (${res.status})`);
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullResponse = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data: ')) continue;
        const jsonStr = trimmed.slice(6).trim();
        if (jsonStr === '[DONE]') continue;
        try {
          const parsed = JSON.parse(jsonStr);
          const delta = parsed?.choices?.[0]?.delta?.content;
          if (delta) {
            fullResponse += delta;
            await onDelta(delta);
          }
        } catch {}
      }
    }

    await onComplete({
      success: true,
      conversation_id: req.conversation_id,
      response: fullResponse,
      duration_seconds: (Date.now() - startTime) / 1000,
      provider: 'router',
    });
  } catch (err: any) {
    await onError(`Router stream failed: ${err?.message || String(err)}`);
  }
}
