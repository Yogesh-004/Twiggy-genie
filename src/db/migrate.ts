import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createDatabase } from './index.js';
import { getConfig } from '../config.js';

export async function runMigrations(): Promise<void> {
  const config = getConfig();
  const handle = await createDatabase(config.DATABASE_URL);
  try {
    await handle.migrate();
    console.log(`Migrations applied cleanly (driver=${handle.driver}).`);
  } finally {
    await handle.close();
  }
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  runMigrations().catch((err) => {
    console.error('Migration failed:', err);
    process.exit(1);
  });
}
