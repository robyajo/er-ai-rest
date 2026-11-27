import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { asc, desc, eq } from 'drizzle-orm';
import type { Context } from 'hono';
import { getDb, isDatabaseConfigured } from './db/index.js';
import {
  conversationMessages,
  conversationSessions,
  hermesMemorySnapshots,
  hermesSettings,
  type HermesSettingsRow,
} from './db/schema.js';
import type {
  ChatRequest,
  ChatResponse,
  HermesConfig,
  HermesConfigUpdate,
  HermesMemorySource,
  ModelInfo,
  OpenAIMessage,
} from './types.js';

const DEFAULT_CONFIG_ID = 'default';
const CONFIG_CACHE_TTL_MS = 30_000;
const MEMORY_CACHE_TTL_MS = 30_000;
const MAX_RESPONSE_CACHE_ENTRIES = 200;

let cachedConfig: HermesSettingsRow | null = null;
let lastConfigFetchAt = 0;

let cachedMemory: {
  memoryMd: string;
  userMd: string;
  source: string;
  fetchedAt: number;
} | null = null;

interface ResponseCacheEntry {
  response: ChatResponse;
  expiresAt: number;
}
const responseCache = new Map<string, ResponseCacheEntry>();

function parseBoolEnv(val: string | undefined, fallback: boolean): boolean {
  if (val === undefined || val === '') return fallback;
  return val.toLowerCase() === 'true' || val === '1' || val.toLowerCase() === 'yes';
}

function getDefaultHermesHome(): string {
  return process.env.HERMES_HOME?.trim() || join(homedir(), '.hermes');
}

export function getHermesBinary(configuredBin?: string | null): string {
  if (configuredBin && existsSync(configuredBin)) {
    return configuredBin;
  }
  if (process.env.HERMES_BIN && existsSync(process.env.HERMES_BIN)) {
    return process.env.HERMES_BIN;
  }

  const userHome = homedir();
  const candidates = [
    join(userHome, '.local/bin/hermes'),
    '/usr/local/bin/hermes',
    '/opt/homebrew/bin/hermes',
    '/home/roby/.local/bin/hermes',
  ];

  for (const c of candidates) {
    if (existsSync(c)) {
      return c;
    }
  }

  return 'hermes';
}

function buildDefaultSettingsRow(): HermesSettingsRow {
  return {
    id: DEFAULT_CONFIG_ID,
    enabled: parseBoolEnv(process.env.HERMES_ENABLED, false),
    memoryEnabled: parseBoolEnv(process.env.HERMES_MEMORY_ENABLED, true),
    conversationMemoryEnabled: true,
    hermesProviderEnabled: false,
    hermesHome: getDefaultHermesHome(),
    hermesBin: getHermesBinary(process.env.HERMES_BIN),
    hermesApiUrl: process.env.HERMES_API_URL?.trim() || null,
    hermesApiKey: process.env.HERMES_API_KEY?.trim() || null,
    hermesModel: process.env.HERMES_MODEL?.trim() || null,
    memorySource: 'hybrid',
    autoSyncHermesMemory: true,
    syncWriteToHermes: false,
    responseCacheEnabled: false,
    responseCacheTtlSeconds: 300,
    maxHistoryMessages: 10,
    memoryMaxChars: 2200,
    systemPromptPrefix: null,
    updatedAt: new Date(),
  };
}

function maskSecret(secret: string | null | undefined): string | null {
  if (!secret) return null;
  if (secret.length <= 8) return '****';
  return `${secret.slice(0, 4)}...${secret.slice(-4)}`;
}

export function toPublicHermesConfig(row: HermesSettingsRow): HermesConfig {
  const source = (
    ['hermes_files', 'neon_db', 'hybrid'].includes(row.memorySource)
      ? row.memorySource
      : 'hybrid'
  ) as HermesMemorySource;

  return {
    id: row.id,
    enabled: row.enabled,
    memory_enabled: row.memoryEnabled,
    conversation_memory_enabled: row.conversationMemoryEnabled,
    hermes_provider_enabled: row.hermesProviderEnabled,
    hermes_home: row.hermesHome,
    hermes_bin: row.hermesBin,
    hermes_api_url: row.hermesApiUrl,
    hermes_api_key_configured: Boolean(row.hermesApiKey),
    hermes_api_key_preview: maskSecret(row.hermesApiKey),
    hermes_model: row.hermesModel,
    memory_source: source,
    auto_sync_hermes_memory: row.autoSyncHermesMemory,
    sync_write_to_hermes: row.syncWriteToHermes,
    response_cache_enabled: row.responseCacheEnabled,
    response_cache_ttl_seconds: row.responseCacheTtlSeconds,
    max_history_messages: row.maxHistoryMessages,
    memory_max_chars: row.memoryMaxChars,
    system_prompt_prefix: row.systemPromptPrefix,
    updated_at: row.updatedAt.toISOString(),
  };
}

export async function getRawHermesConfig(
  forceRefresh = false
): Promise<HermesSettingsRow> {
  const now = Date.now();
  if (!forceRefresh && cachedConfig && now - lastConfigFetchAt < CONFIG_CACHE_TTL_MS) {
    return cachedConfig;
  }

  const db = getDb();
  if (!db) {
    const fallback = cachedConfig || buildDefaultSettingsRow();
    cachedConfig = fallback;
    lastConfigFetchAt = now;
    return fallback;
  }

  try {
    const rows = await db
      .select()
      .from(hermesSettings)
      .where(eq(hermesSettings.id, DEFAULT_CONFIG_ID))
      .limit(1);

    if (rows.length > 0) {
      cachedConfig = rows[0];
      lastConfigFetchAt = now;
      return rows[0];
    }

    const defaults = buildDefaultSettingsRow();
    const [inserted] = await db
      .insert(hermesSettings)
      .values(defaults)
      .onConflictDoNothing()
      .returning();

    const row = inserted || defaults;
    cachedConfig = row;
    lastConfigFetchAt = now;
    return row;
  } catch (err) {
    console.error('[hermes] Failed to load config from DB, using fallback:', err);
    return cachedConfig || buildDefaultSettingsRow();
  }
}

export async function getHermesConfig(forceRefresh = false): Promise<HermesConfig> {
  const row = await getRawHermesConfig(forceRefresh);
  return toPublicHermesConfig(row);
}

export async function updateHermesConfig(
  patch: HermesConfigUpdate
): Promise<{ config: HermesConfig; persistedToDb: boolean }> {
  const current = await getRawHermesConfig(true);

  if (
    patch.memory_source !== undefined &&
    !['hermes_files', 'neon_db', 'hybrid'].includes(patch.memory_source)
  ) {
    throw new Error(
      "Invalid memory_source: must be 'hermes_files', 'neon_db', or 'hybrid'"
    );
  }

  if (
    patch.max_history_messages !== undefined &&
    (!Number.isInteger(patch.max_history_messages) ||
      patch.max_history_messages < 0 ||
      patch.max_history_messages > 100)
  ) {
    throw new Error('Invalid max_history_messages: must be an integer between 0 and 100');
  }

  if (
    patch.memory_max_chars !== undefined &&
    (!Number.isInteger(patch.memory_max_chars) ||
      patch.memory_max_chars < 0 ||
      patch.memory_max_chars > 20000)
  ) {
    throw new Error('Invalid memory_max_chars: must be an integer between 0 and 20000');
  }

  if (
    patch.response_cache_ttl_seconds !== undefined &&
    (!Number.isInteger(patch.response_cache_ttl_seconds) ||
      patch.response_cache_ttl_seconds < 1 ||
      patch.response_cache_ttl_seconds > 86400)
  ) {
    throw new Error(
      'Invalid response_cache_ttl_seconds: must be an integer between 1 and 86400'
    );
  }

  const nextRow: HermesSettingsRow = {
    id: DEFAULT_CONFIG_ID,
    enabled: patch.enabled ?? current.enabled,
    memoryEnabled: patch.memory_enabled ?? current.memoryEnabled,
    conversationMemoryEnabled:
      patch.conversation_memory_enabled ?? current.conversationMemoryEnabled,
    hermesProviderEnabled:
      patch.hermes_provider_enabled ?? current.hermesProviderEnabled,
    hermesHome: patch.hermes_home?.trim() || current.hermesHome,
    hermesBin: patch.hermes_bin?.trim() || current.hermesBin,
    hermesApiUrl:
      patch.hermes_api_url !== undefined
        ? patch.hermes_api_url?.trim() || null
        : current.hermesApiUrl,
    hermesApiKey:
      patch.hermes_api_key !== undefined
        ? patch.hermes_api_key?.trim() || null
        : current.hermesApiKey,
    hermesModel:
      patch.hermes_model !== undefined
        ? patch.hermes_model?.trim() || null
        : current.hermesModel,
    memorySource: patch.memory_source ?? current.memorySource,
    autoSyncHermesMemory:
      patch.auto_sync_hermes_memory ?? current.autoSyncHermesMemory,
    syncWriteToHermes: patch.sync_write_to_hermes ?? current.syncWriteToHermes,
    responseCacheEnabled:
      patch.response_cache_enabled ?? current.responseCacheEnabled,
    responseCacheTtlSeconds:
      patch.response_cache_ttl_seconds ?? current.responseCacheTtlSeconds,
    maxHistoryMessages: patch.max_history_messages ?? current.maxHistoryMessages,
    memoryMaxChars: patch.memory_max_chars ?? current.memoryMaxChars,
    systemPromptPrefix:
      patch.system_prompt_prefix !== undefined
        ? patch.system_prompt_prefix?.trim() || null
        : current.systemPromptPrefix,
    updatedAt: new Date(),
  };

  cachedMemory = null;
  const db = getDb();
  if (!db) {
    cachedConfig = nextRow;
    lastConfigFetchAt = Date.now();
    return {
      config: toPublicHermesConfig(nextRow),
      persistedToDb: false,
    };
  }

  const [saved] = await db
    .insert(hermesSettings)
    .values(nextRow)
    .onConflictDoUpdate({
      target: hermesSettings.id,
      set: {
        enabled: nextRow.enabled,
        memoryEnabled: nextRow.memoryEnabled,
        conversationMemoryEnabled: nextRow.conversationMemoryEnabled,
        hermesProviderEnabled: nextRow.hermesProviderEnabled,
        hermesHome: nextRow.hermesHome,
        hermesBin: nextRow.hermesBin,
        hermesApiUrl: nextRow.hermesApiUrl,
        hermesApiKey: nextRow.hermesApiKey,
        hermesModel: nextRow.hermesModel,
        memorySource: nextRow.memorySource,
        autoSyncHermesMemory: nextRow.autoSyncHermesMemory,
        syncWriteToHermes: nextRow.syncWriteToHermes,
        responseCacheEnabled: nextRow.responseCacheEnabled,
        responseCacheTtlSeconds: nextRow.responseCacheTtlSeconds,
        maxHistoryMessages: nextRow.maxHistoryMessages,
        memoryMaxChars: nextRow.memoryMaxChars,
        systemPromptPrefix: nextRow.systemPromptPrefix,
        updatedAt: nextRow.updatedAt,
      },
    })
    .returning();

  const finalRow = saved || nextRow;
  cachedConfig = finalRow;
  lastConfigFetchAt = Date.now();

  return {
    config: toPublicHermesConfig(finalRow),
    persistedToDb: true,
  };
}

export async function resetHermesConfig(): Promise<{
  config: HermesConfig;
  persistedToDb: boolean;
}> {
  const defaults = buildDefaultSettingsRow();
  return updateHermesConfig({
    enabled: defaults.enabled,
    memory_enabled: defaults.memoryEnabled,
    conversation_memory_enabled: defaults.conversationMemoryEnabled,
    hermes_provider_enabled: defaults.hermesProviderEnabled,
    hermes_home: defaults.hermesHome,
    hermes_bin: defaults.hermesBin,
    hermes_api_url: defaults.hermesApiUrl,
    hermes_api_key: defaults.hermesApiKey,
    hermes_model: defaults.hermesModel,
    memory_source: defaults.memorySource as HermesMemorySource,
    auto_sync_hermes_memory: defaults.autoSyncHermesMemory,
    sync_write_to_hermes: defaults.syncWriteToHermes,
    response_cache_enabled: defaults.responseCacheEnabled,
    response_cache_ttl_seconds: defaults.responseCacheTtlSeconds,
    max_history_messages: defaults.maxHistoryMessages,
    memory_max_chars: defaults.memoryMaxChars,
    system_prompt_prefix: defaults.systemPromptPrefix,
  });
}

export function detectLocalHermes(config?: HermesSettingsRow) {
  const hermesHome = config?.hermesHome || getDefaultHermesHome();
  const hermesBin = getHermesBinary(config?.hermesBin);
  const memoriesDir = join(hermesHome, 'memories');
  const memoryFile = join(memoriesDir, 'MEMORY.md');
  const userFile = join(memoriesDir, 'USER.md');
  const stateDb = join(hermesHome, 'state.db');
  const gatewayStateFile = join(hermesHome, 'gateway_state.json');

  let gatewayRunning = false;
  if (existsSync(gatewayStateFile)) {
    try {
      const gw = JSON.parse(readFileSync(gatewayStateFile, 'utf-8'));
      gatewayRunning = gw?.gateway_state === 'running';
    } catch {}
  }

  return {
    binary_found: existsSync(hermesBin),
    binary_path: hermesBin,
    hermes_home_found: existsSync(hermesHome),
    hermes_home: hermesHome,
    memory_file_found: existsSync(memoryFile),
    user_file_found: existsSync(userFile),
    state_db_found: existsSync(stateDb),
    gateway_running: gatewayRunning,
    database_configured: isDatabaseConfigured(),
  };
}

export function readLocalHermesMemoryFiles(hermesHome: string): {
  memoryMd: string;
  userMd: string;
  memoriesDir: string;
  hasLocalFiles: boolean;
} {
  const memoriesDir = join(hermesHome, 'memories');
  const memoryPath = join(memoriesDir, 'MEMORY.md');
  const userPath = join(memoriesDir, 'USER.md');

  let memoryMd = '';
  let userMd = '';
  let hasLocalFiles = false;

  if (existsSync(memoryPath)) {
    try {
      memoryMd = readFileSync(memoryPath, 'utf-8').trim();
      hasLocalFiles = true;
    } catch {}
  }
  if (existsSync(userPath)) {
    try {
      userMd = readFileSync(userPath, 'utf-8').trim();
      hasLocalFiles = true;
    } catch {}
  }

  return { memoryMd, userMd, memoriesDir, hasLocalFiles };
}

export async function syncHermesMemoryToDb(): Promise<{
  memory_md: string;
  user_md: string;
  source_path: string;
  synced_at: string;
  persisted_to_db: boolean;
}> {
  const config = await getRawHermesConfig();
  const local = readLocalHermesMemoryFiles(config.hermesHome);
  const now = new Date();

  cachedMemory = {
    memoryMd: local.memoryMd,
    userMd: local.userMd,
    source: 'hermes_files',
    fetchedAt: Date.now(),
  };

  const db = getDb();
  if (!db) {
    return {
      memory_md: local.memoryMd,
      user_md: local.userMd,
      source_path: local.memoriesDir,
      synced_at: now.toISOString(),
      persisted_to_db: false,
    };
  }

  const [saved] = await db
    .insert(hermesMemorySnapshots)
    .values({
      profileKey: DEFAULT_CONFIG_ID,
      memoryMd: local.memoryMd,
      userMd: local.userMd,
      sourcePath: local.memoriesDir,
      syncedAt: now,
    })
    .onConflictDoUpdate({
      target: hermesMemorySnapshots.profileKey,
      set: {
        memoryMd: local.memoryMd,
        userMd: local.userMd,
        sourcePath: local.memoriesDir,
        syncedAt: now,
      },
    })
    .returning();

  return {
    memory_md: saved.memoryMd,
    user_md: saved.userMd,
    source_path: saved.sourcePath || local.memoriesDir,
    synced_at: saved.syncedAt.toISOString(),
    persisted_to_db: true,
  };
}

export async function updateHermesMemoryInDb(input: {
  memory_md?: string;
  user_md?: string;
  write_to_local_files?: boolean;
}): Promise<{
  memory_md: string;
  user_md: string;
  synced_at: string;
  persisted_to_db: boolean;
  wrote_local_files: boolean;
}> {
  const config = await getRawHermesConfig();
  const current = await getEffectiveHermesMemory(config, true);

  const nextMemoryMd =
    input.memory_md !== undefined ? input.memory_md : current.memoryMd;
  const nextUserMd = input.user_md !== undefined ? input.user_md : current.userMd;
  const now = new Date();

  let wroteLocalFiles = false;
  const shouldWriteLocal =
    input.write_to_local_files ?? config.syncWriteToHermes;

  if (shouldWriteLocal) {
    const memoriesDir = join(config.hermesHome, 'memories');
    if (existsSync(memoriesDir)) {
      try {
        if (input.memory_md !== undefined) {
          writeFileSync(join(memoriesDir, 'MEMORY.md'), nextMemoryMd, 'utf-8');
        }
        if (input.user_md !== undefined) {
          writeFileSync(join(memoriesDir, 'USER.md'), nextUserMd, 'utf-8');
        }
        wroteLocalFiles = true;
      } catch {}
    }
  }

  cachedMemory = {
    memoryMd: nextMemoryMd,
    userMd: nextUserMd,
    source: 'neon_db',
    fetchedAt: Date.now(),
  };

  const db = getDb();
  if (!db) {
    return {
      memory_md: nextMemoryMd,
      user_md: nextUserMd,
      synced_at: now.toISOString(),
      persisted_to_db: false,
      wrote_local_files: wroteLocalFiles,
    };
  }

  const [saved] = await db
    .insert(hermesMemorySnapshots)
    .values({
      profileKey: DEFAULT_CONFIG_ID,
      memoryMd: nextMemoryMd,
      userMd: nextUserMd,
      sourcePath: join(config.hermesHome, 'memories'),
      syncedAt: now,
    })
    .onConflictDoUpdate({
      target: hermesMemorySnapshots.profileKey,
      set: {
        memoryMd: nextMemoryMd,
        userMd: nextUserMd,
        syncedAt: now,
      },
    })
    .returning();

  return {
    memory_md: saved.memoryMd,
    user_md: saved.userMd,
    synced_at: saved.syncedAt.toISOString(),
    persisted_to_db: true,
    wrote_local_files: wroteLocalFiles,
  };
}

export async function getEffectiveHermesMemory(
  config?: HermesSettingsRow,
  forceFresh = false
): Promise<{ memoryMd: string; userMd: string; source: string }> {
  const cfg = config || (await getRawHermesConfig());
  const now = Date.now();
  if (!forceFresh && cachedMemory && now - cachedMemory.fetchedAt < MEMORY_CACHE_TTL_MS) {
    return {
      memoryMd: cachedMemory.memoryMd,
      userMd: cachedMemory.userMd,
      source: cachedMemory.source,
    };
  }

  const db = getDb();
  const readDbSnapshot = async () => {
    if (!db) return null;
    try {
      const rows = await db
        .select()
        .from(hermesMemorySnapshots)
        .where(eq(hermesMemorySnapshots.profileKey, DEFAULT_CONFIG_ID))
        .limit(1);
      return rows[0] || null;
    } catch {
      return null;
    }
  };

  if (cfg.memorySource === 'neon_db') {
    const snap = await readDbSnapshot();
    const res = {
      memoryMd: snap?.memoryMd || '',
      userMd: snap?.userMd || '',
      source: 'neon_db',
    };
    cachedMemory = { ...res, fetchedAt: now };
    return res;
  }

  const local = readLocalHermesMemoryFiles(cfg.hermesHome);
  if (cfg.memorySource === 'hermes_files') {
    const res = {
      memoryMd: local.memoryMd,
      userMd: local.userMd,
      source: 'hermes_files',
    };
    cachedMemory = { ...res, fetchedAt: now };
    return res;
  }

  // Hybrid mode: prefer local files if present & auto-sync snapshot to Neon DB in background
  if (local.hasLocalFiles && (local.memoryMd || local.userMd)) {
    if (cfg.autoSyncHermesMemory && db) {
      db.insert(hermesMemorySnapshots)
        .values({
          profileKey: DEFAULT_CONFIG_ID,
          memoryMd: local.memoryMd,
          userMd: local.userMd,
          sourcePath: local.memoriesDir,
          syncedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: hermesMemorySnapshots.profileKey,
          set: {
            memoryMd: local.memoryMd,
            userMd: local.userMd,
            sourcePath: local.memoriesDir,
            syncedAt: new Date(),
          },
        })
        .catch(() => {});
    }
    const res = {
      memoryMd: local.memoryMd,
      userMd: local.userMd,
      source: 'hybrid:hermes_files',
    };
    cachedMemory = { ...res, fetchedAt: now };
    return res;
  }

  const snap = await readDbSnapshot();
  const res = {
    memoryMd: snap?.memoryMd || '',
    userMd: snap?.userMd || '',
    source: snap ? 'hybrid:neon_db' : 'none',
  };
  cachedMemory = { ...res, fetchedAt: now };
  return res;
}

function buildHermesMemoryBlock(
  config: HermesSettingsRow,
  memory: { memoryMd: string; userMd: string }
): string {
  const sections: string[] = [];

  if (config.systemPromptPrefix?.trim()) {
    sections.push(config.systemPromptPrefix.trim());
  }

  const cleanUser = memory.userMd.replace(/§/g, '\n').trim();
  const cleanMemory = memory.memoryMd.replace(/§/g, '\n').trim();

  if (cleanUser) {
    sections.push(`[User Profile]\n${cleanUser}`);
  }
  if (cleanMemory) {
    sections.push(`[System & Environment Memory]\n${cleanMemory}`);
  }

  if (sections.length === 0) return '';

  let combined = sections.join('\n\n');
  const limit = Math.max(0, config.memoryMaxChars);
  if (limit > 0 && combined.length > limit) {
    combined = `${combined.slice(0, limit)}\n...(truncated)`;
  }

  return `<hermes_memory>\n${combined}\n</hermes_memory>`;
}

export function resolveSessionId(
  c: Context,
  body?: { conversation_id?: string; session_id?: string } | null
): string | undefined {
  const fromBody = body?.conversation_id?.trim() || body?.session_id?.trim();
  if (fromBody) return fromBody;

  const fromHeader =
    c.req.header('x-hermes-session-id')?.trim() ||
    c.req.header('x-conversation-id')?.trim() ||
    c.req.header('x-session-id')?.trim();
  return fromHeader || undefined;
}

export function resolveHermesFlags(
  c: Context,
  body?: { use_hermes_memory?: boolean; use_cache?: boolean } | null
): {
  memoryOverride?: boolean;
  cacheOverride?: boolean;
} {
  const memHeader = c.req.header('x-hermes-memory')?.toLowerCase();
  let memoryOverride = body?.use_hermes_memory;
  if (memoryOverride === undefined && memHeader !== undefined) {
    if (memHeader === 'true' || memHeader === '1') memoryOverride = true;
    if (memHeader === 'false' || memHeader === '0') memoryOverride = false;
  }

  const cacheHeader = c.req.header('x-hermes-cache')?.toLowerCase();
  let cacheOverride = body?.use_cache;
  if (cacheOverride === undefined && cacheHeader !== undefined) {
    if (cacheHeader === 'true' || cacheHeader === '1') cacheOverride = true;
    if (cacheHeader === 'false' || cacheHeader === '0') cacheOverride = false;
  }

  return { memoryOverride, cacheOverride };
}

export async function preparePromptWithHermesMemory(params: {
  prompt: string;
  sessionId?: string;
  memoryOverride?: boolean;
}): Promise<{
  effectivePrompt: string;
  memoryApplied: boolean;
  sessionId?: string;
}> {
  const config = await getRawHermesConfig();
  const shouldApply =
    params.memoryOverride !== undefined
      ? params.memoryOverride
      : config.enabled && config.memoryEnabled;

  if (!shouldApply) {
    return {
      effectivePrompt: params.prompt,
      memoryApplied: false,
      sessionId: params.sessionId,
    };
  }

  const parts: string[] = [];
  const memory = await getEffectiveHermesMemory(config);
  const memBlock = buildHermesMemoryBlock(config, memory);
  if (memBlock) {
    parts.push(memBlock);
  }

  if (params.sessionId && config.conversationMemoryEnabled) {
    const historyBlock = await buildConversationHistoryText(
      params.sessionId,
      config.maxHistoryMessages
    );
    if (historyBlock) {
      parts.push(historyBlock);
    }
  }

  if (parts.length === 0) {
    return {
      effectivePrompt: params.prompt,
      memoryApplied: false,
      sessionId: params.sessionId,
    };
  }

  parts.push(`User: ${params.prompt}`);
  return {
    effectivePrompt: parts.join('\n\n'),
    memoryApplied: true,
    sessionId: params.sessionId,
  };
}

export async function prepareMessagesWithHermesMemory(params: {
  messages: OpenAIMessage[];
  sessionId?: string;
  memoryOverride?: boolean;
}): Promise<{
  effectiveMessages: OpenAIMessage[];
  memoryApplied: boolean;
  sessionId?: string;
}> {
  const config = await getRawHermesConfig();
  const shouldApply =
    params.memoryOverride !== undefined
      ? params.memoryOverride
      : config.enabled && config.memoryEnabled;

  if (!shouldApply) {
    return {
      effectiveMessages: params.messages,
      memoryApplied: false,
      sessionId: params.sessionId,
    };
  }

  const memory = await getEffectiveHermesMemory(config);
  const memBlock = buildHermesMemoryBlock(config, memory);
  const result: OpenAIMessage[] = [];

  if (memBlock) {
    result.push({
      role: 'system',
      content: `${memBlock}\n\nUse the remembered context above naturally without asking the user to repeat information already known.`,
    });
  }

  // Only prepend DB conversation history when client sends a single new message
  // (e.g., lightweight client relying on server-side conversation memory).
  if (
    params.sessionId &&
    config.conversationMemoryEnabled &&
    params.messages.length <= 1
  ) {
    const dbHistory = await getSessionMessagesForContext(
      params.sessionId,
      config.maxHistoryMessages
    );
    if (dbHistory.summary) {
      result.push({
        role: 'system',
        content: `[Previous Conversation Summary]\n${dbHistory.summary}`,
      });
    }
    for (const msg of dbHistory.messages) {
      result.push({
        role: msg.role as 'system' | 'user' | 'assistant',
        content: msg.content,
      });
    }
  }

  for (const m of params.messages) {
    result.push(m);
  }

  return {
    effectiveMessages: result,
    memoryApplied: result.length > params.messages.length,
    sessionId: params.sessionId,
  };
}

async function getSessionMessagesForContext(
  sessionId: string,
  maxMessages: number
): Promise<{
  summary: string | null;
  messages: Array<{ role: string; content: string }>;
}> {
  const db = getDb();
  if (!db || maxMessages <= 0) {
    return { summary: null, messages: [] };
  }

  try {
    const [session] = await db
      .select()
      .from(conversationSessions)
      .where(eq(conversationSessions.id, sessionId))
      .limit(1);

    const rows = await db
      .select({
        role: conversationMessages.role,
        content: conversationMessages.content,
      })
      .from(conversationMessages)
      .where(eq(conversationMessages.sessionId, sessionId))
      .orderBy(desc(conversationMessages.id))
      .limit(maxMessages);

    return {
      summary: session?.summary || null,
      messages: rows.reverse(),
    };
  } catch {
    return { summary: null, messages: [] };
  }
}

async function buildConversationHistoryText(
  sessionId: string,
  maxMessages: number
): Promise<string> {
  const { summary, messages } = await getSessionMessagesForContext(
    sessionId,
    maxMessages
  );

  const lines: string[] = [];
  if (summary) {
    lines.push(`[Previous Conversation Summary]\n${summary}`);
  }
  if (messages.length > 0) {
    const formatted = messages
      .map((m) => `${m.role === 'assistant' ? 'Assistant' : 'User'}: ${m.content}`)
      .join('\n');
    lines.push(`<conversation_history>\n${formatted}\n</conversation_history>`);
  }

  return lines.join('\n\n');
}

function buildCompactSummary(
  existingSummary: string | null,
  olderMessages: Array<{ role: string; content: string }>
): string {
  const snippets = olderMessages
    .map((m) => {
      const label = m.role === 'assistant' ? 'A' : 'U';
      const clean = m.content.replace(/\s+/g, ' ').trim().slice(0, 140);
      return `${label}: ${clean}`;
    })
    .join(' | ');

  const combined = existingSummary ? `${existingSummary} | ${snippets}` : snippets;
  if (combined.length <= 1200) return combined;
  return `...${combined.slice(combined.length - 1200)}`;
}

export async function recordConversationTurn(params: {
  sessionId?: string;
  userMessage: string;
  assistantMessage: string;
  provider?: string;
  model?: string;
  memoryOverride?: boolean;
}): Promise<void> {
  if (!params.sessionId || !params.userMessage || !params.assistantMessage) {
    return;
  }

  const config = await getRawHermesConfig();
  const memoryActive =
    params.memoryOverride !== undefined
      ? params.memoryOverride
      : config.enabled && config.memoryEnabled;

  if (!memoryActive || !config.conversationMemoryEnabled) {
    return;
  }

  const db = getDb();
  if (!db) return;

  try {
    const now = new Date();
    const [existing] = await db
      .select()
      .from(conversationSessions)
      .where(eq(conversationSessions.id, params.sessionId))
      .limit(1);

    const title =
      existing?.title ||
      params.userMessage.replace(/\s+/g, ' ').trim().slice(0, 80);

    if (!existing) {
      await db.insert(conversationSessions).values({
        id: params.sessionId,
        title,
        provider: params.provider || null,
        model: params.model || null,
        messageCount: 2,
        createdAt: now,
        updatedAt: now,
      });
    } else {
      await db
        .update(conversationSessions)
        .set({
          provider: params.provider || existing.provider,
          model: params.model || existing.model,
          messageCount: existing.messageCount + 2,
          updatedAt: now,
        })
        .where(eq(conversationSessions.id, params.sessionId));
    }

    await db.insert(conversationMessages).values([
      {
        sessionId: params.sessionId,
        role: 'user',
        content: params.userMessage,
        provider: params.provider || null,
        model: params.model || null,
        createdAt: now,
      },
      {
        sessionId: params.sessionId,
        role: 'assistant',
        content: params.assistantMessage,
        provider: params.provider || null,
        model: params.model || null,
        createdAt: now,
      },
    ]);

    // Compact older turns into rolling summary if exceeding maxHistoryMessages * 2
    const keepCount = Math.max(4, config.maxHistoryMessages);
    const allMsgs = await db
      .select({
        id: conversationMessages.id,
        role: conversationMessages.role,
        content: conversationMessages.content,
      })
      .from(conversationMessages)
      .where(eq(conversationMessages.sessionId, params.sessionId))
      .orderBy(asc(conversationMessages.id));

    if (allMsgs.length > keepCount * 2) {
      const overflowCount = allMsgs.length - keepCount;
      const overflow = allMsgs.slice(0, overflowCount);
      const nextSummary = buildCompactSummary(
        existing?.summary || null,
        overflow
      );
      await db
        .update(conversationSessions)
        .set({ summary: nextSummary, updatedAt: new Date() })
        .where(eq(conversationSessions.id, params.sessionId));
    }
  } catch (err) {
    console.error('[hermes] Failed to persist conversation turn:', err);
  }
}

export async function listConversationSessions(limit = 30) {
  const db = getDb();
  if (!db) return [];

  return db
    .select()
    .from(conversationSessions)
    .orderBy(desc(conversationSessions.updatedAt))
    .limit(Math.min(Math.max(1, limit), 100));
}

export async function getConversationSession(sessionId: string) {
  const db = getDb();
  if (!db) return null;

  const [session] = await db
    .select()
    .from(conversationSessions)
    .where(eq(conversationSessions.id, sessionId))
    .limit(1);

  if (!session) return null;

  const messages = await db
    .select()
    .from(conversationMessages)
    .where(eq(conversationMessages.sessionId, sessionId))
    .orderBy(asc(conversationMessages.id));

  return { session, messages };
}

export async function deleteConversationSession(sessionId: string): Promise<boolean> {
  const db = getDb();
  if (!db) return false;

  const deleted = await db
    .delete(conversationSessions)
    .where(eq(conversationSessions.id, sessionId))
    .returning({ id: conversationSessions.id });

  return deleted.length > 0;
}

export async function isResponseCacheActive(
  cacheOverride?: boolean
): Promise<{ active: boolean; ttlSeconds: number }> {
  const config = await getRawHermesConfig();
  const active =
    cacheOverride !== undefined
      ? cacheOverride
      : config.enabled && config.responseCacheEnabled;
  return {
    active,
    ttlSeconds: config.responseCacheTtlSeconds,
  };
}

export function makeResponseCacheKey(params: {
  provider: string;
  model: string;
  prompt: string;
  sessionId?: string;
}): string {
  return createHash('sha256')
    .update(
      `${params.provider}::${params.model}::${params.sessionId || ''}::${params.prompt}`
    )
    .digest('hex');
}

export function getCachedChatResponse(key: string): ChatResponse | null {
  const entry = responseCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    responseCache.delete(key);
    return null;
  }
  return { ...entry.response, cached: true };
}

export function setCachedChatResponse(
  key: string,
  response: ChatResponse,
  ttlSeconds: number
): void {
  if (!response.success || !response.response) return;
  if (responseCache.size >= MAX_RESPONSE_CACHE_ENTRIES) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey) responseCache.delete(oldestKey);
  }
  responseCache.set(key, {
    response,
    expiresAt: Date.now() + ttlSeconds * 1000,
  });
}

export function clearResponseCache(): number {
  const count = responseCache.size;
  responseCache.clear();
  return count;
}

export function getHermesModels(): ModelInfo[] {
  return [
    {
      id: 'hermes-agent',
      name: 'Hermes Agent (Local Memory & Tools)',
      provider: 'hermes',
      description:
        'Routes through local Hermes Agent with persistent memory and session continuity',
    },
  ];
}

export function isHermesTarget(model?: string, provider?: string): boolean {
  if (provider === 'hermes') return true;
  if (!model) return false;
  const m = model.toLowerCase();
  return (
    m === 'hermes' ||
    m === 'hermes-agent' ||
    m.startsWith('hermes/') ||
    m.startsWith('hermes:')
  );
}

function buildHermesCliArgs(
  req: ChatRequest,
  config: HermesSettingsRow
): string[] {
  const args = [
    'chat',
    '--query-file',
    '-',
    '--oneshot',
    '--format',
    'stream-json',
    '--source',
    'tool',
  ];

  const model =
    req.model && !['hermes', 'hermes-agent', 'auto'].includes(req.model)
      ? req.model.replace(/^hermes[:/]/i, '')
      : config.hermesModel;
  if (model) {
    args.push('-m', model);
  }

  if (req.conversation_id) {
    args.push('--continue', req.conversation_id, '--create-if-missing');
  }

  if (req.effort && ['low', 'medium', 'high', 'xhigh', 'max'].includes(req.effort)) {
    args.push('--reasoning', req.effort);
  }

  return args;
}

export async function executeHermes(req: ChatRequest): Promise<ChatResponse> {
  const config = await getRawHermesConfig();

  // Mode 1: Hermes Gateway HTTP API Server (if configured)
  if (config.hermesApiUrl) {
    const baseUrl = config.hermesApiUrl.replace(/\/+$/, '');
    const startTime = Date.now();
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (config.hermesApiKey) {
        headers['Authorization'] = `Bearer ${config.hermesApiKey}`;
      }
      if (req.conversation_id) {
        headers['X-Hermes-Session-Id'] = req.conversation_id;
      }

      const res = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: req.model || config.hermesModel || 'hermes-agent',
          messages:
            req.messages && req.messages.length > 0
              ? req.messages
              : [{ role: 'user', content: req.prompt }],
          stream: false,
          temperature: req.temperature,
          max_tokens: req.max_tokens,
        }),
      });

      const data = (await res.json()) as any;
      if (!res.ok) {
        return {
          success: false,
          response: '',
          error: data?.error?.message || `Hermes API error (${res.status})`,
          provider: 'hermes',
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
        provider: 'hermes',
      };
    } catch (err: any) {
      return {
        success: false,
        response: '',
        error: `Failed to reach Hermes API server at ${baseUrl}: ${err.message}`,
        provider: 'hermes',
      };
    }
  }

  // Mode 2: Local `hermes chat --query-file - --format stream-json`
  const binary = getHermesBinary(config.hermesBin);
  const args = buildHermesCliArgs(req, config);

  return new Promise((resolve) => {
    const proc = spawn(binary, args, {
      cwd: req.cwd || process.cwd(),
      env: { ...process.env, HERMES_HOME: config.hermesHome },
    });

    let buffer = '';
    let textParts = '';
    let stderr = '';
    let finalResult: ChatResponse | null = null;

    proc.stdout.on('data', (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const ev = JSON.parse(trimmed);
          if (ev.type === 'text' && ev.text) {
            textParts += ev.text;
          } else if (ev.type === 'result') {
            finalResult = {
              success: ev.exit_code === 0 && !ev.error,
              conversation_id: ev.session_id || req.conversation_id,
              response: ev.text || textParts,
              duration_seconds:
                typeof ev.duration_ms === 'number'
                  ? ev.duration_ms / 1000
                  : undefined,
              usage: ev.tokens
                ? {
                    input_tokens: ev.tokens.input || 0,
                    output_tokens: ev.tokens.output || 0,
                    cache_read_tokens: ev.tokens.cache_read || 0,
                    total_tokens: ev.tokens.total || 0,
                  }
                  : undefined,
              error: ev.error,
              provider: 'hermes',
            };
          }
        } catch {}
      }
    });

    proc.stderr.on('data', (d) => {
      stderr += d.toString();
    });

    proc.on('close', (code) => {
      if (finalResult) {
        resolve(finalResult);
        return;
      }
      resolve({
        success: code === 0 && Boolean(textParts),
        conversation_id: req.conversation_id,
        response: textParts.trim(),
        error: code !== 0 ? stderr.trim() || `Hermes exited with code ${code}` : undefined,
        provider: 'hermes',
      });
    });

    proc.on('error', (err) => {
      resolve({
        success: false,
        response: '',
        error: `Failed to spawn hermes: ${err.message}`,
        provider: 'hermes',
      });
    });

    proc.stdin.write(req.prompt);
    proc.stdin.end();
  });
}

export async function executeHermesStream(
  req: ChatRequest,
  onDelta: (text: string) => void | Promise<void>,
  onComplete: (result: ChatResponse) => void | Promise<void>,
  onError: (error: string) => void | Promise<void>
): Promise<void> {
  const config = await getRawHermesConfig();

  if (config.hermesApiUrl) {
    const baseUrl = config.hermesApiUrl.replace(/\/+$/, '');
    const startTime = Date.now();
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (config.hermesApiKey) {
        headers['Authorization'] = `Bearer ${config.hermesApiKey}`;
      }
      if (req.conversation_id) {
        headers['X-Hermes-Session-Id'] = req.conversation_id;
      }

      const res = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: req.model || config.hermesModel || 'hermes-agent',
          messages:
            req.messages && req.messages.length > 0
              ? req.messages
              : [{ role: 'user', content: req.prompt }],
          stream: true,
          temperature: req.temperature,
          max_tokens: req.max_tokens,
        }),
      });

      if (!res.ok || !res.body) {
        const errText = await res.text();
        await onError(`Hermes API stream error (${res.status}): ${errText}`);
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
            const delta = parsed.choices?.[0]?.delta?.content;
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
        provider: 'hermes',
      });
      return;
    } catch (err: any) {
      await onError(`Failed to stream from Hermes API: ${err.message}`);
      return;
    }
  }

  const binary = getHermesBinary(config.hermesBin);
  const args = buildHermesCliArgs(req, config);

  return new Promise<void>((resolve) => {
    const proc = spawn(binary, args, {
      cwd: req.cwd || process.cwd(),
      env: { ...process.env, HERMES_HOME: config.hermesHome },
    });

    let buffer = '';
    let fullResponse = '';
    let stderr = '';
    let completed = false;

    proc.stdout.on('data', async (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const ev = JSON.parse(trimmed);
          if (ev.type === 'text' && ev.text) {
            fullResponse += ev.text;
            await onDelta(ev.text);
          } else if (ev.type === 'result') {
            completed = true;
            if (ev.error && !fullResponse) {
              await onError(String(ev.error));
            } else {
              await onComplete({
                success: ev.exit_code === 0 && !ev.error,
                conversation_id: ev.session_id || req.conversation_id,
                response: ev.text || fullResponse,
                duration_seconds:
                  typeof ev.duration_ms === 'number'
                    ? ev.duration_ms / 1000
                    : undefined,
                usage: ev.tokens
                  ? {
                      input_tokens: ev.tokens.input || 0,
                      output_tokens: ev.tokens.output || 0,
                      cache_read_tokens: ev.tokens.cache_read || 0,
                      total_tokens: ev.tokens.total || 0,
                    }
                  : undefined,
                provider: 'hermes',
              });
            }
          }
        } catch {}
      }
    });

    proc.stderr.on('data', (d) => {
      stderr += d.toString();
    });

    proc.on('close', async (code) => {
      if (!completed) {
        if (code !== 0 && !fullResponse) {
          await onError(stderr.trim() || `Hermes exited with code ${code}`);
        } else {
          await onComplete({
            success: true,
            conversation_id: req.conversation_id,
            response: fullResponse,
            provider: 'hermes',
          });
        }
      }
      resolve();
    });

    proc.on('error', async (err) => {
      await onError(`Failed to spawn hermes: ${err.message}`);
      resolve();
    });

    proc.stdin.write(req.prompt);
    proc.stdin.end();
  });
}

export async function getHermesLocalStats(): Promise<{
  memory_bytes: number;
  user_bytes: number;
  state_db_bytes: number;
}> {
  const cfg = await getRawHermesConfig();
  const memPath = join(cfg.hermesHome, 'memories', 'MEMORY.md');
  const userPath = join(cfg.hermesHome, 'memories', 'USER.md');
  const statePath = join(cfg.hermesHome, 'state.db');

  const safeSize = (p: string) => {
    try {
      return existsSync(p) ? statSync(p).size : 0;
    } catch {
      return 0;
    }
  };

  return {
    memory_bytes: safeSize(memPath),
    user_bytes: safeSize(userPath),
    state_db_bytes: safeSize(statePath),
  };
}
