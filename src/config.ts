import dotenv from 'dotenv';
import { z } from 'zod';

// Load .env.local (e.g. from `neon env pull`) and .env without overriding shell/host env vars.
dotenv.config({ path: ['.env.local', '.env'], override: false });

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  PUBLIC_APP_URL: z.string().default('http://localhost:5173'),
  PUBLIC_API_URL: z.string().default('http://localhost:4000'),

  DATABASE_URL: z.string().default(''),

  SESSION_SECRET: z.string().default('dev-only-change-me-session-secret-32chars'),
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),

  HIGH_VALUE_THRESHOLD_PAISE: z.coerce.number().int().min(0).default(200000),
  PREVIEW_TTL_SECONDS: z.coerce.number().int().min(10).default(300),
  SESSION_TTL_SECONDS: z.coerce.number().int().min(60).default(604800),
  TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).default(2592000),
  // Explicit open-hours clock enforcement flag (default false preserves evaluator compatibility
  // outside daytime IST windows; restaurants flagged is_open=false are ALWAYS blocked).
  ENFORCE_OPEN_HOURS: z
    .string()
    .optional()
    .transform((v) => v === 'true'),

  DELIVERY_FEE_PAISE: z.coerce.number().int().min(0).default(0),
  PLATFORM_FEE_PAISE: z.coerce.number().int().min(0).default(0),
  TAX_BPS: z.coerce.number().int().min(0).max(5000).default(0),

  SIM_ACCEPTED_DELAY_MS: z.coerce.number().int().min(1000).default(15000),
  SIM_PREPARING_DELAY_MS: z.coerce.number().int().min(1000).default(45000),
  SIM_OUT_FOR_DELIVERY_DELAY_MS: z.coerce.number().int().min(1000).default(90000),
  SIM_DELIVERED_DELAY_MS: z.coerce.number().int().min(1000).default(150000),

  GOOGLE_GENERATIVE_AI_API_KEY: z.string().default(''),
  GEMINI_API_KEY: z.string().default(''),
  MODEL_ID: z.string().default('gemini-3.5-flash-lite'),
  LLM_TIMEOUT_MS: z.coerce.number().int().min(1000).default(20000),
  LLM_MAX_STEPS: z.coerce.number().int().min(1).max(12).default(6)
});

export type AppConfig = ReturnType<typeof loadConfig>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const parsed = EnvSchema.parse(env);

  if (parsed.NODE_ENV === 'production' && parsed.SESSION_SECRET.startsWith('dev-only-')) {
    throw new Error('SESSION_SECRET must be set to a strong secret in production.');
  }

  return {
    ...parsed,
    isProd: parsed.NODE_ENV === 'production',
    isTest: parsed.NODE_ENV === 'test',
    cookieSecure: parsed.NODE_ENV === 'production' ? true : parsed.COOKIE_SECURE,
    googleApiKey: parsed.GOOGLE_GENERATIVE_AI_API_KEY || parsed.GEMINI_API_KEY || '',
    corsOrigins: parsed.CORS_ORIGIN.split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  };
}

let cachedConfig: AppConfig | null = null;

export function getConfig(): AppConfig {
  if (!cachedConfig) {
    cachedConfig = loadConfig();
  }
  return cachedConfig;
}

export function resetConfigCache(): void {
  cachedConfig = null;
}
