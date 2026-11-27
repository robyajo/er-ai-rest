import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.js';

export type AppDatabase = NodePgDatabase<typeof schema>;

let poolInstance: Pool | null = null;
let dbInstance: AppDatabase | null = null;

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

export function getPool(): Pool | null {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    return null;
  }

  if (!poolInstance) {
    poolInstance = new Pool({
      connectionString,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });
  }

  return poolInstance;
}

export function getDb(): AppDatabase | null {
  if (dbInstance) {
    return dbInstance;
  }

  const pool = getPool();
  if (!pool) {
    return null;
  }

  dbInstance = drizzle(pool, { schema });
  return dbInstance;
}

export async function checkDbHealth(): Promise<{
  configured: boolean;
  connected: boolean;
  error?: string;
}> {
  if (!isDatabaseConfigured()) {
    return { configured: false, connected: false };
  }

  const pool = getPool();
  if (!pool) {
    return { configured: false, connected: false };
  }

  try {
    await pool.query('SELECT 1');
    return { configured: true, connected: true };
  } catch (err: any) {
    return {
      configured: true,
      connected: false,
      error: err?.message || 'Database health check failed',
    };
  }
}

export async function closeDb(): Promise<void> {
  if (poolInstance) {
    await poolInstance.end();
    poolInstance = null;
    dbInstance = null;
  }
}
