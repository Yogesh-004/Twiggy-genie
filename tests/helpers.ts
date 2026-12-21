import { createDatabase, type DatabaseHandle } from '../src/db/index.js';
import { seedDatabase } from '../src/db/seed.js';
import { createApp, type AppInstance } from '../src/app.js';
import { FrozenClock } from '../src/clock.js';
import { resetConfigCache } from '../src/config.js';
import { genId } from '../src/auth/crypto.js';

export interface TestContext {
  dbHandle: DatabaseHandle;
  clock: FrozenClock;
  instance: AppInstance;
  cleanup: () => Promise<void>;
}

/**
 * Creates a fresh isolated in-memory PostgreSQL (PGlite) database seeded with the
 * real twiggy_genie_v1 dataset and a frozen daytime clock (13:00 IST — all open_hours open).
 */
export async function createTestContext(options?: {
  initialTimeIso?: string;
  enforceHours?: boolean;
}): Promise<TestContext> {
  process.env.NODE_ENV = 'test';
  process.env.DELIVERY_FEE_PAISE = '0';
  process.env.PLATFORM_FEE_PAISE = '0';
  process.env.TAX_BPS = '0';
  process.env.HIGH_VALUE_THRESHOLD_PAISE = '200000';
  process.env.PREVIEW_TTL_SECONDS = '300';
  process.env.SIM_ACCEPTED_DELAY_MS = '10000';
  process.env.SIM_PREPARING_DELAY_MS = '30000';
  process.env.SIM_OUT_FOR_DELIVERY_DELAY_MS = '60000';
  process.env.SIM_DELIVERED_DELAY_MS = '120000';
  process.env.GOOGLE_GENERATIVE_AI_API_KEY = '';
  process.env.GEMINI_API_KEY = '';
  resetConfigCache();

  // 13:00 IST (07:30 UTC) -> inside 10:00-23:00 IST window
  const clock = new FrozenClock(options?.initialTimeIso ?? '2026-12-21T07:30:00.000Z');
  const dbHandle = await createDatabase('pglite://memory');
  await dbHandle.migrate();
  await seedDatabase(dbHandle.db);

  const instance = createApp(dbHandle, {
    clock,
    enforceHours: options?.enforceHours ?? false,
    disableRateLimit: true
  });

  return {
    dbHandle,
    clock,
    instance,
    cleanup: async () => {
      await dbHandle.close();
    }
  };
}

export async function createTestUser(
  ctx: TestContext,
  overrides?: {
    email?: string;
    password?: string;
    name?: string;
    diet?: 'nonveg' | 'egg' | 'veg' | 'jain';
    allergens?: string[];
    city?: string;
    address?: string;
    budgetPaise?: number | null;
  }
) {
  const email = overrides?.email ?? `${genId('u')}@example.com`;
  const password = overrides?.password ?? 'StrongPass!123';
  const res = await ctx.instance.authService.signup({
    email,
    password,
    name: overrides?.name ?? 'Test User',
    diet: overrides?.diet ?? 'nonveg',
    allergens: overrides?.allergens ?? [],
    city: overrides?.city ?? 'Bengaluru',
    address: overrides?.address ?? '12 MG Road, Bengaluru',
    budgetPaise: overrides?.budgetPaise ?? null
  });
  const token = await ctx.instance.authService.createApiToken(res.user.id, 'Test MCP Token');
  return { ...res, password, apiToken: token.token, tokenId: token.id };
}
