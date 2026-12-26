import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { eq, desc } from 'drizzle-orm';
import type { DatabaseHandle } from './db/index.js';
import { conversations, messages } from './db/schema.js';
import { AuthService } from './auth/service.js';
import { createAuthMiddleware } from './auth/middleware.js';
import { CatalogService } from './domain/search.js';
import { CartService } from './domain/cart.js';
import { OrderService } from './domain/orders.js';
import { DomainError } from './domain/errors.js';
import { createApiRouter } from './api/routes.js';
import { createBonusRouter } from './api/weatherRoutes.js';
import { WeatherService } from './domain/weather.js';
import { createMcpExpressHandler } from './mcp/server.js';
import { runTurn } from './agent/runTurn.js';
import { getConfig } from './config.js';
import { systemClock, type Clock } from './clock.js';

export interface AppInstance {
  app: express.Express;
  authService: AuthService;
  catalogService: CatalogService;
  cartService: CartService;
  orderService: OrderService;
}

const ChatBodySchema = z.object({
  message: z.string().min(1).max(2000),
  conversation_id: z.string().max(64).optional(),
  confirm_preview_id: z.string().max(64).optional(),
  high_value_confirm: z.boolean().optional(),
  idempotency_key: z.string().min(1).max(80).optional()
});

export function createApp(
  dbHandle: DatabaseHandle,
  options?: { clock?: Clock; enforceHours?: boolean; disableRateLimit?: boolean; weatherService?: WeatherService }
): AppInstance {
  const config = getConfig();
  const clock = options?.clock ?? systemClock;
  const authService = new AuthService(dbHandle.db, clock);
  const catalogService = new CatalogService(dbHandle.db, clock);
  const cartService = new CartService(dbHandle.db, clock);
  const orderService = new OrderService(dbHandle.db, clock);

  const deps = {
    catalog: catalogService,
    cart: cartService,
    orders: orderService,
    enforceHours: options?.enforceHours ?? config.ENFORCE_OPEN_HOURS
  };

  const { attachAuth, requireAuth, requireCsrf } = createAuthMiddleware(authService);

  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' }
    })
  );

  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin) return cb(null, true);
        if (config.corsOrigins.includes(origin) || config.corsOrigins.includes('*')) {
          return cb(null, true);
        }
        return cb(null, false);
      },
      credentials: true,
      allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'MCP-Protocol-Version', 'Mcp-Session-Id'],
      exposedHeaders: ['Mcp-Session-Id']
    })
  );

  app.use(cookieParser());
  app.use(express.json({ limit: '512kb' }));
  app.use(attachAuth);

  if (!options?.disableRateLimit && !config.isTest) {
    app.use(
      '/api/auth',
      rateLimit({
        windowMs: 15 * 60 * 1000,
        max: 60,
        standardHeaders: true,
        legacyHeaders: false
      })
    );
    app.use(
      '/api/chat',
      rateLimit({
        windowMs: 60 * 1000,
        max: 30,
        standardHeaders: true,
        legacyHeaders: false
      })
    );
    app.use(
      '/api/eval/token',
      rateLimit({
        windowMs: 60 * 1000,
        max: 120,
        standardHeaders: true,
        legacyHeaders: false
      })
    );
  }

  // Health & Readiness endpoints (public, no secrets)
  app.get('/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'twiggy-genie',
      status: 'alive',
      timestamp: clock.now().toISOString()
    });
  });

  app.get('/ready', async (_req, res) => {
    try {
      const dbOk = await dbHandle.ping();
      if (!dbOk) {
        res.status(503).json({ ok: false, status: 'not_ready', db: false });
        return;
      }
      res.json({
        ok: true,
        status: 'ready',
        db: true,
        driver: dbHandle.driver,
        llm_mode: config.googleApiKey ? 'llm' : 'deterministic-fallback',
        model_id: config.MODEL_ID,
        timestamp: clock.now().toISOString()
      });
    } catch {
      res.status(503).json({ ok: false, status: 'not_ready', db: false });
    }
  });

  // REST API (existing contracts untouched)
  app.use(
    '/api',
    createApiRouter({
      authService,
      deps,
      onPingDb: () => dbHandle.ping()
    })
  );

  // Additive optional bonus routes (feature-flagged, zero DB migrations, graceful fallback)
  const rawWeatherTimeout = Number(process.env.WEATHER_TIMEOUT_MS);
  const weatherTimeoutMs =
    Number.isFinite(rawWeatherTimeout) && rawWeatherTimeout >= 1000 && rawWeatherTimeout <= 15000
      ? Math.round(rawWeatherTimeout)
      : undefined;
  const weatherService =
    options?.weatherService ??
    new WeatherService({
      clock,
      enabled: process.env.ENABLE_WEATHER_SUGGESTIONS !== 'false',
      timeoutMs: weatherTimeoutMs
    });
  app.use(
    '/api',
    createBonusRouter({
      authService,
      deps,
      weatherService
    })
  );

  // Conversations & Genie Chat
  app.get('/api/conversations', requireAuth, async (req, res, next) => {
    try {
      const rows = await dbHandle.db
        .select()
        .from(conversations)
        .where(eq(conversations.userId, req.auth!.user.id))
        .orderBy(desc(conversations.updatedAt));
      res.json({
        ok: true,
        conversations: rows.map((c) => ({
          id: c.id,
          title: c.title,
          created_at: c.createdAt.toISOString(),
          updated_at: c.updatedAt.toISOString()
        }))
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/conversations/:id/messages', requireAuth, async (req, res, next) => {
    try {
      const convId = String(req.params.id);
      const [conv] = await dbHandle.db
        .select()
        .from(conversations)
        .where(eq(conversations.id, convId))
        .limit(1);
      if (!conv || conv.userId !== req.auth!.user.id) {
        throw new DomainError('NOT_FOUND', 'Conversation not found.');
      }
      const rows = await dbHandle.db
        .select()
        .from(messages)
        .where(eq(messages.conversationId, convId))
        .orderBy(messages.createdAt);
      res.json({
        ok: true,
        messages: rows.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          tool_traces: m.toolTraces,
          metadata: m.metadata,
          created_at: m.createdAt.toISOString()
        }))
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/chat', requireAuth, requireCsrf, async (req, res, next) => {
    try {
      const parsed = ChatBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new DomainError('VALIDATION_ERROR', 'Invalid chat message payload.');
      }
      const result = await runTurn(
        dbHandle.db,
        deps,
        {
          user: req.auth!.user,
          message: parsed.data.message,
          conversationId: parsed.data.conversation_id,
          explicitConfirmAction: parsed.data.confirm_preview_id
            ? {
                previewId: parsed.data.confirm_preview_id,
                highValueConfirm: parsed.data.high_value_confirm,
                idempotencyKey: parsed.data.idempotency_key
              }
            : undefined
        },
        clock
      );
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  // G1: Streaming chat endpoint over SSE (live tool-call trace + streamed reply chunks + final DB snapshot)
  app.post('/api/chat/stream', requireAuth, requireCsrf, async (req, res) => {
    const parsed = ChatBodySchema.safeParse(req.body);
    if (!parsed.success) {
      const err = new DomainError('VALIDATION_ERROR', 'Invalid chat message payload.');
      res.status(err.httpStatus).json(err.toJSON());
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;
    req.on('close', () => {
      closed = true;
    });

    const writeEvent = (event: string, data: unknown) => {
      if (closed || res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      const result = await runTurn(
        dbHandle.db,
        deps,
        {
          user: req.auth!.user,
          message: parsed.data.message,
          conversationId: parsed.data.conversation_id,
          explicitConfirmAction: parsed.data.confirm_preview_id
            ? {
                previewId: parsed.data.confirm_preview_id,
                highValueConfirm: parsed.data.high_value_confirm,
                idempotencyKey: parsed.data.idempotency_key
              }
            : undefined,
          onEvent: (evt) => {
            if (evt.type === 'trace') writeEvent('trace', evt.trace);
            else if (evt.type === 'delta') writeEvent('delta', { text: evt.text });
          }
        },
        clock
      );
      writeEvent('done', { ok: true, ...result });
    } catch (err) {
      if (err instanceof DomainError) {
        writeEvent('error', { code: err.code, message: err.message });
      } else {
        console.error('Unhandled streaming chat error:', err instanceof Error ? err.message : 'Unknown error');
        writeEvent('error', { code: 'INTERNAL_ERROR', message: 'An unexpected server error occurred.' });
      }
    } finally {
      if (!res.writableEnded) res.end();
    }
  });

  // MCP Streamable HTTP endpoint at exact path /mcp
  const mcpExpressHandler = createMcpExpressHandler(deps);
  app.all('/mcp', async (req, res, next) => {
    try {
      await mcpExpressHandler(req, res);
    } catch (err) {
      next(err);
    }
  });

  // 404 handler
  app.use((_req, res) => {
    res.status(404).json({
      ok: false,
      error: { code: 'NOT_FOUND', message: 'Endpoint not found.' }
    });
  });

  // Centralized safe error handler (never leaks stack traces or secrets)
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      if (err instanceof DomainError) {
        res.status(err.httpStatus).json(err.toJSON());
        return;
      }
      if (err instanceof SyntaxError && 'body' in err) {
        res.status(400).json({
          ok: false,
          error: { code: 'VALIDATION_ERROR', message: 'Malformed JSON request body.' }
        });
        return;
      }
      console.error('Unhandled server error:', err instanceof Error ? err.message : 'Unknown error');
      res.status(500).json({
        ok: false,
        error: { code: 'INTERNAL_ERROR', message: 'An unexpected server error occurred.' }
      });
    }
  );

  return { app, authService, catalogService, cartService, orderService };
}
