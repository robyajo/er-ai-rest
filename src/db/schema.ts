import {
  boolean,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const hermesSettings = pgTable('hermes_settings', {
  id: text('id').primaryKey().default('default'),
  enabled: boolean('enabled').notNull().default(false),
  memoryEnabled: boolean('memory_enabled').notNull().default(true),
  conversationMemoryEnabled: boolean('conversation_memory_enabled')
    .notNull()
    .default(true),
  hermesProviderEnabled: boolean('hermes_provider_enabled')
    .notNull()
    .default(false),
  hermesHome: text('hermes_home').notNull().default('/home/roby/.hermes'),
  hermesBin: text('hermes_bin').notNull().default('/home/roby/.local/bin/hermes'),
  hermesApiUrl: text('hermes_api_url'),
  hermesApiKey: text('hermes_api_key'),
  hermesModel: text('hermes_model'),
  memorySource: text('memory_source').notNull().default('hybrid'),
  autoSyncHermesMemory: boolean('auto_sync_hermes_memory').notNull().default(true),
  syncWriteToHermes: boolean('sync_write_to_hermes').notNull().default(false),
  responseCacheEnabled: boolean('response_cache_enabled')
    .notNull()
    .default(false),
  responseCacheTtlSeconds: integer('response_cache_ttl_seconds')
    .notNull()
    .default(300),
  maxHistoryMessages: integer('max_history_messages').notNull().default(10),
  memoryMaxChars: integer('memory_max_chars').notNull().default(2200),
  systemPromptPrefix: text('system_prompt_prefix'),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const hermesMemorySnapshots = pgTable('hermes_memory_snapshots', {
  id: serial('id').primaryKey(),
  profileKey: text('profile_key').notNull().unique().default('default'),
  memoryMd: text('memory_md').notNull().default(''),
  userMd: text('user_md').notNull().default(''),
  sourcePath: text('source_path'),
  syncedAt: timestamp('synced_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const conversationSessions = pgTable('conversation_sessions', {
  id: text('id').primaryKey(),
  title: text('title'),
  provider: text('provider'),
  model: text('model'),
  summary: text('summary'),
  messageCount: integer('message_count').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const conversationMessages = pgTable('conversation_messages', {
  id: serial('id').primaryKey(),
  sessionId: text('session_id')
    .notNull()
    .references(() => conversationSessions.id, { onDelete: 'cascade' }),
  role: text('role').notNull(),
  content: text('content').notNull(),
  provider: text('provider'),
  model: text('model'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type HermesSettingsRow = typeof hermesSettings.$inferSelect;
export type NewHermesSettingsRow = typeof hermesSettings.$inferInsert;
export type HermesMemorySnapshotRow = typeof hermesMemorySnapshots.$inferSelect;
export type ConversationSessionRow = typeof conversationSessions.$inferSelect;
export type ConversationMessageRow = typeof conversationMessages.$inferSelect;
