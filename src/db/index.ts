import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzleNodePg, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { drizzle as drizzlePglite, type PgliteDatabase } from 'drizzle-orm/pglite';
import { Pool } from 'pg';
import fs from 'node:fs';
import path from 'node:path';
import * as schema from './schema.js';
import { SCHEMA_DDL } from './ddl.js';

export type AppDb = NodePgDatabase<typeof schema> | PgliteDatabase<typeof schema>;

export interface DatabaseHandle {
  db: AppDb;
  driver: 'pg' | 'pglite';
  migrate: () => Promise<void>;
  ping: () => Promise<boolean>;
  close: () => Promise<void>;
}

export async function createDatabase(databaseUrl = ''): Promise<DatabaseHandle> {
  const url = databaseUrl.trim();

  if (url.startsWith('postgres://') || url.startsWith('postgresql://')) {
    const isLocalHost =
      url.includes('localhost') ||
      url.includes('127.0.0.1') ||
      url.includes('sslmode=disable') ||
      /@(?:db|postgres)(?::\d+)?\//.test(url);
    const pool = new Pool({
      connectionString: url,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
      ssl: isLocalHost ? false : { rejectUnauthorized: true }
    });
    const db = drizzleNodePg(pool, { schema });
    return {
      db,
      driver: 'pg',
      migrate: async () => {
        await pool.query(SCHEMA_DDL);
      },
      ping: async () => {
        const res = await pool.query('SELECT 1 AS ok');
        return res.rowCount === 1;
      },
      close: async () => {
        await pool.end();
      }
    };
  }

  let dataDir: string | undefined;
  if (url === '' || url === 'pglite://memory' || url === 'memory') {
    dataDir = url === 'pglite://memory' || url === 'memory' ? undefined : path.resolve('.pglite/twiggy');
  } else if (url.startsWith('pglite://')) {
    dataDir = path.resolve(url.slice('pglite://'.length));
  } else {
    throw new Error(`Unsupported DATABASE_URL format: ${url.slice(0, 16)}...`);
  }

  if (dataDir) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  const client = dataDir ? new PGlite(dataDir) : new PGlite();
  await client.waitReady;
  const db = drizzlePglite(client, { schema });

  return {
    db,
    driver: 'pglite',
    migrate: async () => {
      await client.exec(SCHEMA_DDL);
    },
    ping: async () => {
      const res = await client.query('SELECT 1 AS ok');
      return res.rows.length === 1;
    },
    close: async () => {
      await client.close();
    }
  };
}
