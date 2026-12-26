import { Router } from 'express';
import { z } from 'zod';
import { AuthService } from '../auth/service.js';
import { generateOpaqueToken, genId } from '../auth/crypto.js';
import { SESSION_COOKIE_NAME, createAuthMiddleware } from '../auth/middleware.js';
import type { DomainDeps } from '../mcp/tools.js';
import { DomainError } from '../domain/errors.js';
import { getConfig } from '../config.js';
import { normalizeDiet } from '../domain/policy.js';

const DATASET_CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'] as const;
const DATASET_CITY_MAP = new Map(DATASET_CITIES.map((c) => [c.toLowerCase(), c]));

const DietInputSchema = z.enum(['nonveg', 'egg', 'eggetarian', 'veg', 'jain']);
const UserDietInputSchema = z.enum([
  'all',
  'nonveg',
  'non-vegetarian',
  'egg',
  'eggetarian',
  'veg',
  'vegetarian',
  'vegan',
  'jain'
]);

const EvalTokenSchema = z.object({
  diet: DietInputSchema,
  allergens: z.array(z.string().max(40)).max(25).default([]),
  city: z.string().trim().min(1).max(80),
  budget: z.number().finite().positive().max(100000).optional()
});

const SignupSchema = z.object({
  email: z.string().email().max(200),
  password: z.string().min(8).max(128),
  name: z.string().min(1).max(120),
  diet: UserDietInputSchema.optional(),
  allergens: z.array(z.string().max(40)).max(25).optional(),
  city: z.string().max(80).optional(),
  address: z.string().max(300).optional(),
  address_lat: z.number().finite().nullable().optional(),
  address_lng: z.number().finite().nullable().optional(),
  budget_inr: z.number().positive().max(100000).nullable().optional()
});

const LoginSchema = z.object({
  email: z.string().email().max(200),
  password: z.string().min(1).max(128)
});

const ProfilePatchSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  diet: UserDietInputSchema.optional(),
  allergens: z.array(z.string().max(40)).max(25).optional(),
  city: z.string().max(80).optional(),
  address: z.string().max(300).optional(),
  address_lat: z.number().finite().nullable().optional(),
  address_lng: z.number().finite().nullable().optional(),
  budget_inr: z.number().positive().max(100000).nullable().optional()
});

const CartItemSchema = z.object({
  dish_id: z.string().min(1).max(20),
  quantity: z.number().int().min(0).max(50),
  replace_cart: z.boolean().optional(),
  max_total_inr: z.number().positive().max(50000).optional(),
  max_eta_minutes: z.number().int().min(1).max(240).optional(),
  exclude_allergens: z.array(z.string().max(40)).max(20).optional(),
  diet: UserDietInputSchema.optional()
});

const PreviewSchema = z.object({
  address: z.string().max(300).optional(),
  address_lat: z.number().finite().nullable().optional(),
  address_lng: z.number().finite().nullable().optional()
});

const PlaceOrderSchema = z.object({
  preview_id: z.string().min(1).max(64),
  confirm: z.boolean(),
  high_value_confirm: z.boolean().optional(),
  idempotency_key: z.string().max(80).optional()
});

const CancelOrderSchema = z.object({
  reason: z.string().max(200).optional()
});

const TokenCreateSchema = z.object({
  name: z.string().min(1).max(80).default('MCP Client Token'),
  ttl_seconds: z.number().int().min(60).max(31536000).optional()
});

function setSessionCookie(res: import('express').Response, sessionToken: string, expiresAt: Date) {
  const config = getConfig();
  res.cookie(SESSION_COOKIE_NAME, sessionToken, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: config.COOKIE_SAME_SITE,
    expires: expiresAt,
    path: '/'
  });
}

function clearSessionCookie(res: import('express').Response) {
  const config = getConfig();
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: config.COOKIE_SAME_SITE,
    path: '/'
  });
}

function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new DomainError('VALIDATION_ERROR', 'Invalid request payload.', {
      details: { issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) }
    });
  }
  return parsed.data;
}

export function createApiRouter(params: {
  authService: AuthService;
  deps: DomainDeps;
  onPingDb: () => Promise<boolean>;
}) {
  const { authService, deps } = params;
  const { requireAuth, requireCsrf } = createAuthMiddleware(authService);
  const router = Router();

  // ---- Automated Evaluation Token Contract ----
  // Exact path: POST /api/eval/token -> { token: "..." }
  // Creates a fresh isolated user with profile & dataset-derived city centroid coordinates.
  router.post('/eval/token', async (req, res, next) => {
    try {
      const body = parseBody(EvalTokenSchema, req.body);
      const canonicalCity = DATASET_CITY_MAP.get(body.city.toLowerCase());
      if (!canonicalCity) {
        throw new DomainError(
          'VALIDATION_ERROR',
          `Unsupported city "${body.city}". Must be one of: ${DATASET_CITIES.join(', ')}.`
        );
      }

      const cityCoords = await deps.catalog.resolveDestination(canonicalCity);
      const uniqueTag = genId('eval');
      const created = await authService.signup({
        email: `${uniqueTag}@eval.twiggy.local`,
        password: generateOpaqueToken('pw'),
        name: `Eval User ${uniqueTag.slice(-6)}`,
        diet: normalizeDiet(body.diet),
        allergens: body.allergens,
        city: canonicalCity,
        address: `${canonicalCity} Default Eval Address`,
        addressLat: cityCoords?.lat ?? null,
        addressLng: cityCoords?.lng ?? null,
        budgetPaise: body.budget !== undefined ? Math.round(body.budget * 100) : null
      });

      const tok = await authService.createApiToken(created.user.id, 'Automated Eval Token', 86400);
      res.status(200).json({ token: tok.token });
    } catch (err) {
      next(err);
    }
  });

  // ---- Auth ----
  router.post('/auth/signup', async (req, res, next) => {
    try {
      const body = parseBody(SignupSchema, req.body);
      const result = await authService.signup({
        email: body.email,
        password: body.password,
        name: body.name,
        diet: body.diet ? normalizeDiet(body.diet) : undefined,
        allergens: body.allergens,
        city: body.city,
        address: body.address,
        addressLat: body.address_lat,
        addressLng: body.address_lng,
        budgetPaise:
          body.budget_inr !== undefined && body.budget_inr !== null
            ? Math.round(body.budget_inr * 100)
            : null
      });
      setSessionCookie(res, result.sessionToken, result.expiresAt);
      res.status(201).json({
        ok: true,
        user: result.user,
        csrf_token: result.csrfToken
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/auth/login', async (req, res, next) => {
    try {
      const body = parseBody(LoginSchema, req.body);
      const result = await authService.login(body);
      setSessionCookie(res, result.sessionToken, result.expiresAt);
      res.json({
        ok: true,
        user: result.user,
        csrf_token: result.csrfToken
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/auth/logout', requireAuth, requireCsrf, async (req, res, next) => {
    try {
      const cookieToken = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
      await authService.revokeSession(cookieToken);
      clearSessionCookie(res);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/auth/me', requireAuth, (req, res) => {
    res.json({
      ok: true,
      user: req.auth!.user,
      auth_type: req.auth!.authType,
      csrf_token: req.auth!.csrfToken ?? null
    });
  });

  // ---- Profile ----
  router.get('/profile', requireAuth, async (req, res, next) => {
    try {
      const user = await authService.getUserById(req.auth!.user.id);
      res.json({ ok: true, user });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/profile', requireAuth, requireCsrf, async (req, res, next) => {
    try {
      const body = parseBody(ProfilePatchSchema, req.body);
      const updated = await authService.updateProfile(req.auth!.user.id, {
        name: body.name,
        diet: body.diet ? normalizeDiet(body.diet) : undefined,
        allergens: body.allergens,
        city: body.city,
        address: body.address,
        addressLat: body.address_lat,
        addressLng: body.address_lng,
        budgetPaise:
          body.budget_inr === undefined
            ? undefined
            : body.budget_inr === null
              ? null
              : Math.round(body.budget_inr * 100)
      });
      res.json({ ok: true, user: updated });
    } catch (err) {
      next(err);
    }
  });

  // ---- API Bearer Tokens (for MCP clients) ----
  router.get('/tokens', requireAuth, async (req, res, next) => {
    try {
      const tokens = await authService.listApiTokens(req.auth!.user.id);
      res.json({ ok: true, tokens });
    } catch (err) {
      next(err);
    }
  });

  router.post('/tokens', requireAuth, requireCsrf, async (req, res, next) => {
    try {
      const body = parseBody(TokenCreateSchema, req.body ?? {});
      const token = await authService.createApiToken(req.auth!.user.id, body.name, body.ttl_seconds);
      res.status(201).json({ ok: true, token });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/tokens/:id', requireAuth, requireCsrf, async (req, res, next) => {
    try {
      const revoked = await authService.revokeApiToken(req.auth!.user.id, String(req.params.id));
      if (!revoked) {
        throw new DomainError('NOT_FOUND', 'Token not found or already revoked.');
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // ---- Restaurants & Menus ----
  router.get('/restaurants', requireAuth, async (req, res, next) => {
    try {
      const q = req.query;
      const result = await deps.catalog.searchRestaurants(req.auth!.user, {
        query: typeof q.q === 'string' ? q.q : undefined,
        city: typeof q.city === 'string' ? q.city : undefined,
        cuisine: typeof q.cuisine === 'string' ? q.cuisine : undefined,
        vegOnly: q.veg_only === 'true',
        diet: typeof q.diet === 'string' ? normalizeDiet(q.diet) : undefined,
        excludeAllergens:
          typeof q.exclude_allergens === 'string'
            ? q.exclude_allergens.split(',').filter(Boolean)
            : undefined,
        maxPricePaise: q.max_price_inr ? Math.round(Number(q.max_price_inr) * 100) : undefined,
        maxPriceBand: q.max_price_band ? Number(q.max_price_band) : undefined,
        minRating: q.min_rating ? Number(q.min_rating) : undefined,
        maxEtaMinutes: q.max_eta_minutes ? Number(q.max_eta_minutes) : undefined,
        openOnly: q.open_only !== 'false',
        minSpice: q.min_spice !== undefined ? Number(q.min_spice) : undefined,
        maxSpice: q.max_spice !== undefined ? Number(q.max_spice) : undefined,
        limit: q.limit ? Number(q.limit) : 15,
        enforceHours: deps.enforceHours
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.get('/restaurants/:id/menu', requireAuth, async (req, res, next) => {
    try {
      // Never expose unsafe dishes on the public REST menu endpoint, regardless of query params.
      const result = await deps.catalog.getMenu(req.auth!.user, String(req.params.id), {
        query: typeof req.query.q === 'string' ? req.query.q : undefined,
        includeUnsafe: false,
        enforceHours: deps.enforceHours
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  // ---- Cart ----
  router.get('/cart', requireAuth, async (req, res, next) => {
    try {
      const cart = await deps.cart.getCartView(req.auth!.user, deps.enforceHours);
      res.json({ ok: true, cart });
    } catch (err) {
      next(err);
    }
  });

  router.post('/cart/items', requireAuth, requireCsrf, async (req, res, next) => {
    try {
      const body = parseBody(CartItemSchema, req.body);
      const cart = await deps.cart.addToCart(req.auth!.user, {
        dishId: body.dish_id,
        quantity: body.quantity,
        replaceCart: body.replace_cart,
        enforceHours: deps.enforceHours,
        extraConstraints: {
          diet: body.diet ? normalizeDiet(body.diet) : undefined,
          allergens: body.exclude_allergens,
          maxTotalPaise: body.max_total_inr !== undefined ? Math.round(body.max_total_inr * 100) : undefined,
          maxEtaMinutes: body.max_eta_minutes
        }
      });
      res.json({ ok: true, cart });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/cart', requireAuth, requireCsrf, async (req, res, next) => {
    try {
      const cart = await deps.cart.clearCart(req.auth!.user, deps.enforceHours);
      res.json({ ok: true, cart });
    } catch (err) {
      next(err);
    }
  });

  // ---- Orders ----
  router.post('/orders/preview', requireAuth, requireCsrf, async (req, res, next) => {
    try {
      const body = parseBody(PreviewSchema, req.body ?? {});
      const preview = await deps.orders.previewOrder(req.auth!.user, {
        address: body.address,
        addressLat: body.address_lat,
        addressLng: body.address_lng,
        enforceHours: deps.enforceHours
      });
      res.json({ ok: true, preview });
    } catch (err) {
      next(err);
    }
  });

  router.post('/orders', requireAuth, requireCsrf, async (req, res, next) => {
    try {
      const body = parseBody(PlaceOrderSchema, req.body);
      const order = await deps.orders.placeOrder(req.auth!.user, {
        previewId: body.preview_id,
        confirm: body.confirm,
        highValueConfirm: body.high_value_confirm,
        idempotencyKey: body.idempotency_key,
        enforceHours: deps.enforceHours
      });
      res.status(201).json({ ok: true, order });
    } catch (err) {
      next(err);
    }
  });

  router.get('/orders', requireAuth, async (req, res, next) => {
    try {
      const list = await deps.orders.listOrders(req.auth!.user.id);
      res.json({ ok: true, orders: list });
    } catch (err) {
      next(err);
    }
  });

  router.get('/orders/:id', requireAuth, async (req, res, next) => {
    try {
      const order = await deps.orders.trackOrder(req.auth!.user.id, String(req.params.id));
      res.json({ ok: true, order });
    } catch (err) {
      next(err);
    }
  });

  // G3: Live order tracking stream via Server-Sent Events (SSE), strictly user-isolated
  router.get('/orders/:id/stream', requireAuth, async (req, res, next) => {
    try {
      const userId = req.auth!.user.id;
      const orderId = String(req.params.id);
      const initial = await deps.orders.trackOrder(userId, orderId);

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const emit = (order: typeof initial) => {
        res.write(`event: status\ndata: ${JSON.stringify(order)}\n\n`);
      };

      emit(initial);
      let lastStatus = initial.status;
      const terminal = new Set(['DELIVERED', 'CANCELLED']);
      if (terminal.has(lastStatus)) {
        res.end();
        return;
      }

      const timer = setInterval(() => {
        void deps.orders
          .trackOrder(userId, orderId)
          .then((current) => {
            if (current.status !== lastStatus) {
              lastStatus = current.status;
              emit(current);
            }
            if (terminal.has(current.status)) {
              clearInterval(timer);
              res.end();
            }
          })
          .catch(() => {
            clearInterval(timer);
            res.end();
          });
      }, 3000);

      req.on('close', () => {
        clearInterval(timer);
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/orders/:id/cancel', requireAuth, requireCsrf, async (req, res, next) => {
    try {
      const body = parseBody(CancelOrderSchema, req.body ?? {});
      const order = await deps.orders.cancelOrder(req.auth!.user.id, String(req.params.id), body.reason);
      res.json({ ok: true, order });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
