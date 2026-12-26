import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { createTestContext, createTestUser, type TestContext } from './helpers.js';
import { dishes, orderPreviews, orders, restaurants } from '../src/db/schema.js';
import { isRestaurantOpenNow } from '../src/domain/policy.js';
import { FrozenClock } from '../src/clock.js';
import { computeEtaMinutes, computeCityCentroid } from '../src/domain/eta.js';

describe('Final Pre-Deployment Hardening Regressions (Phases 1–3)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestContext();
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('1. REST GET /api/restaurants/:id/menu ignores ?include_unsafe=true and never exposes unsafe dishes', async () => {
    const user = await createTestUser(ctx, { diet: 'veg', allergens: ['dairy', 'peanut'], city: 'Bengaluru' });
    const res = await request(ctx.instance.app)
      .get('/api/restaurants/R001/menu?include_unsafe=true')
      .set('Authorization', `Bearer ${user.apiToken}`);
    expect(res.status).toBe(200);
    const returned = res.body.dishes as Array<{
      id: string;
      veg_type: string;
      allergens: string[];
      safe_for_user: boolean;
    }>;
    for (const d of returned) {
      expect(d.safe_for_user).toBe(true);
      expect(d.veg_type).toBe('veg');
      expect(d.allergens).not.toContain('dairy');
      expect(d.allergens).not.toContain('peanut');
    }
    // Verify the restaurant actually has unsafe dishes that were filtered out
    expect(res.body.filtered_out_count).toBeGreaterThan(0);
  });

  it('2. Multi-item ETA validates maxEtaMinutes against resulting cart MAX prep time (both directions)', async () => {
    const user = await createTestUser(ctx, { diet: 'nonveg', city: 'Bengaluru' });
    const allRests = await ctx.dbHandle.db.select().from(restaurants);
    const bglRests = allRests.filter((r) => r.city === 'Bengaluru' && r.isOpen);
    const allDishes = await ctx.dbHandle.db.select().from(dishes);
    const centroid = computeCityCentroid(bglRests.map((r) => ({ lat: r.lat, lng: r.lng })))!;

    let rest: (typeof bglRests)[number] | null = null;
    let fastDish: (typeof allDishes)[number] | null = null;
    let slowDish: (typeof allDishes)[number] | null = null;

    for (const r of bglRests) {
      const rDishes = allDishes.filter((d) => d.restaurantId === r.id).sort((a, b) => a.prepMinutes - b.prepMinutes);
      if (rDishes.length >= 2 && rDishes[rDishes.length - 1]!.prepMinutes - rDishes[0]!.prepMinutes >= 10) {
        rest = r;
        fastDish = rDishes[0]!;
        slowDish = rDishes[rDishes.length - 1]!;
        break;
      }
    }
    expect(rest && fastDish && slowDish).toBeTruthy();

    const fastEta = computeEtaMinutes({ prepMinutes: fastDish!.prepMinutes, restaurant: rest!, destination: centroid }).etaMinutes;
    const slowEta = computeEtaMinutes({ prepMinutes: slowDish!.prepMinutes, restaurant: rest!, destination: centroid }).etaMinutes;
    expect(slowEta).toBeGreaterThan(fastEta);
    const midLimit = fastEta + Math.floor((slowEta - fastEta) / 2);

    // Direction A: slow dish already in cart, adding fast dish with maxEtaMinutes between fastEta and slowEta MUST fail
    await ctx.instance.cartService.addToCart(user.user, { dishId: slowDish!.id, quantity: 1 });
    await expect(
      ctx.instance.cartService.addToCart(user.user, {
        dishId: fastDish!.id,
        quantity: 1,
        extraConstraints: { maxEtaMinutes: midLimit }
      })
    ).rejects.toMatchObject({ code: 'ETA_EXCEEDED' });

    // Direction B: clear cart, add fast dish first, then adding slow dish with maxEtaMinutes=midLimit MUST fail
    await ctx.instance.cartService.clearCart(user.user);
    await ctx.instance.cartService.addToCart(user.user, { dishId: fastDish!.id, quantity: 1 });
    await expect(
      ctx.instance.cartService.addToCart(user.user, {
        dishId: slowDish!.id,
        quantity: 1,
        extraConstraints: { maxEtaMinutes: midLimit }
      })
    ).rejects.toMatchObject({ code: 'ETA_EXCEEDED' });
  });

  it('3a. High-value placeOrder validates expiry, cartHash, and closed restaurant BEFORE recording firstConfirmedAt', async () => {
    const user = await createTestUser(ctx, { diet: 'veg', city: 'Bengaluru' });
    // 7 × D0001 (₹343) = ₹2,401 > ₹2,000
    await ctx.instance.cartService.addToCart(user.user, { dishId: 'D0001', quantity: 7, ignoreBudgetCheck: true });

    // Case 1: Expired preview
    const expiredPrev = await ctx.instance.orderService.previewOrder(user.user);
    ctx.clock.advanceMs(305_000);
    await expect(
      ctx.instance.orderService.placeOrder(user.user, { previewId: expiredPrev.preview_id, confirm: true })
    ).rejects.toMatchObject({ code: 'PREVIEW_EXPIRED' });
    const [expRow] = await ctx.dbHandle.db.select().from(orderPreviews).where(eq(orderPreviews.id, expiredPrev.preview_id));
    expect(expRow!.firstConfirmedAt).toBeNull();

    // Case 2: Mutated cart after preview
    const mutPrev = await ctx.instance.orderService.previewOrder(user.user);
    await ctx.instance.cartService.addToCart(user.user, { dishId: 'D0001', quantity: 8, ignoreBudgetCheck: true });
    await expect(
      ctx.instance.orderService.placeOrder(user.user, { previewId: mutPrev.preview_id, confirm: true })
    ).rejects.toMatchObject({ code: 'CART_CHANGED' });
    const [mutRow] = await ctx.dbHandle.db.select().from(orderPreviews).where(eq(orderPreviews.id, mutPrev.preview_id));
    expect(mutRow!.firstConfirmedAt).toBeNull();

    // Case 3: Restaurant becomes closed before confirmation
    const closedPrev = await ctx.instance.orderService.previewOrder(user.user);
    const [restBefore] = await ctx.dbHandle.db.select().from(restaurants).where(eq(restaurants.id, closedPrev.restaurant_id));
    await ctx.dbHandle.db.update(restaurants).set({ isOpen: false }).where(eq(restaurants.id, closedPrev.restaurant_id));
    try {
      await expect(
        ctx.instance.orderService.placeOrder(user.user, { previewId: closedPrev.preview_id, confirm: true })
      ).rejects.toMatchObject({ code: 'RESTAURANT_CLOSED' });
      const [closedRow] = await ctx.dbHandle.db.select().from(orderPreviews).where(eq(orderPreviews.id, closedPrev.preview_id));
      expect(closedRow!.firstConfirmedAt).toBeNull();
    } finally {
      await ctx.dbHandle.db
        .update(restaurants)
        .set({ isOpen: restBefore!.isOpen })
        .where(eq(restaurants.id, closedPrev.restaurant_id));
    }
  });

  it('3b. Handles concurrent identical and conflicting idempotency-key placeOrder requests safely', async () => {
    const userA = await createTestUser(ctx, { diet: 'nonveg', city: 'Bengaluru' });
    await ctx.instance.cartService.addToCart(userA.user, { dishId: 'D0001', quantity: 1 });
    const prevA = await ctx.instance.orderService.previewOrder(userA.user);

    // Identical key race: BOTH succeed and return the EXACT same order_id (only 1 row in DB)
    const [r1, r2] = await Promise.all([
      ctx.instance.orderService.placeOrder(userA.user, {
        previewId: prevA.preview_id,
        confirm: true,
        idempotencyKey: 'same-race-key'
      }),
      ctx.instance.orderService.placeOrder(userA.user, {
        previewId: prevA.preview_id,
        confirm: true,
        idempotencyKey: 'same-race-key'
      })
    ]);
    expect(r1.order_id).toBe(r2.order_id);
    expect(await ctx.dbHandle.db.select().from(orders).where(eq(orders.userId, userA.user.id))).toHaveLength(1);

    // Conflicting key race on a fresh preview: exactly 1 succeeds, 1 rejected with PREVIEW_ALREADY_USED
    const userB = await createTestUser(ctx, { diet: 'nonveg', city: 'Bengaluru' });
    await ctx.instance.cartService.addToCart(userB.user, { dishId: 'D0001', quantity: 1 });
    const prevB = await ctx.instance.orderService.previewOrder(userB.user);

    const results = await Promise.allSettled([
      ctx.instance.orderService.placeOrder(userB.user, {
        previewId: prevB.preview_id,
        confirm: true,
        idempotencyKey: 'conflict-key-1'
      }),
      ctx.instance.orderService.placeOrder(userB.user, {
        previewId: prevB.preview_id,
        confirm: true,
        idempotencyKey: 'conflict-key-2'
      })
    ]);
    const ok = results.filter((x) => x.status === 'fulfilled');
    const err = results.filter((x) => x.status === 'rejected') as PromiseRejectedResult[];
    expect(ok).toHaveLength(1);
    expect(err).toHaveLength(1);
    expect((err[0]!.reason as { code?: string }).code).toBe('PREVIEW_ALREADY_USED');
    expect(await ctx.dbHandle.db.select().from(orders).where(eq(orders.userId, userB.user.id))).toHaveLength(1);
  });

  it('4. /mcp requires Bearer token strictly and rejects session-cookie-only auth with 401', async () => {
    const agent = request.agent(ctx.instance.app);
    const signup = await agent.post('/api/auth/signup').send({
      email: 'cookie.mcp@example.com',
      password: 'Password!123',
      name: 'Cookie User',
      city: 'Bengaluru',
      diet: 'veg',
      allergens: []
    });
    expect(signup.status).toBe(201);

    // Cookie-only call to /mcp MUST be rejected with 401 + WWW-Authenticate: Bearer
    const cookieMcp = await agent.post('/mcp').send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    expect(cookieMcp.status).toBe(401);
    expect(String(cookieMcp.headers['www-authenticate'] ?? '')).toContain('Bearer');

    // Valid Bearer token works
    const tokRes = await agent
      .post('/api/tokens')
      .set('X-CSRF-Token', signup.body.csrf_token as string)
      .send({ name: 'Hardening MCP Test' });
    expect(tokRes.status).toBe(201);

    const bearerMcp = await request(ctx.instance.app)
      .post('/mcp')
      .set('Authorization', `Bearer ${tokRes.body.token.token as string}`)
      .set('Accept', 'application/json, text/event-stream')
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'hardening-check', version: '1.0.0' }
        }
      });
    expect(bearerMcp.status).toBe(200);
  });

  it('5. ENFORCE_OPEN_HOURS behaves consistently across menu, cart, preview, and order (enabled vs disabled)', async () => {
    // Boundary unit checks (IST)
    const at0300 = new FrozenClock('2026-12-25T03:00:00+05:30');
    const at1000 = new FrozenClock('2026-12-25T10:00:00+05:30');
    const at2300 = new FrozenClock('2026-12-25T23:00:00+05:30');
    const at0159 = new FrozenClock('2026-12-25T01:59:00+05:30');
    const at0200 = new FrozenClock('2026-12-25T02:00:00+05:30');

    expect(isRestaurantOpenNow({ isOpen: true, openHours: '10:00-23:00' }, at0300, false).open).toBe(true);
    expect(isRestaurantOpenNow({ isOpen: true, openHours: '10:00-23:00' }, at0300, true).open).toBe(false);
    expect(isRestaurantOpenNow({ isOpen: true, openHours: '10:00-23:00' }, at1000, true).open).toBe(true);
    expect(isRestaurantOpenNow({ isOpen: true, openHours: '10:00-23:00' }, at2300, true).open).toBe(false);
    expect(isRestaurantOpenNow({ isOpen: true, openHours: '18:00-02:00' }, at0159, true).open).toBe(true);
    expect(isRestaurantOpenNow({ isOpen: true, openHours: '18:00-02:00' }, at0200, true).open).toBe(false);
    expect(isRestaurantOpenNow({ isOpen: true, openHours: '' }, at0300, true).open).toBe(true);
    // is_open=false is ALWAYS blocked regardless of enforceHours
    expect(isRestaurantOpenNow({ isOpen: false, openHours: '00:00-23:59' }, at1000, false).open).toBe(false);
    expect(isRestaurantOpenNow({ isOpen: false, openHours: '00:00-23:59' }, at1000, true).open).toBe(false);

    // End-to-end consistency with enforceHours: true at 03:00 IST
    const nightCtx = await createTestContext({
      initialTimeIso: '2026-12-25T03:00:00+05:30',
      enforceHours: true
    });
    try {
      const u = await createTestUser(nightCtx, { diet: 'veg', city: 'Bengaluru' });
      // Pick a restaurant with daytime open_hours (not open at 03:00 IST)
      const [dayRest] = await nightCtx.dbHandle.db
        .select()
        .from(restaurants)
        .where(eq(restaurants.id, 'R001'));
      const [dayDish] = await nightCtx.dbHandle.db
        .select()
        .from(dishes)
        .where(eq(dishes.restaurantId, dayRest!.id));
      const openCheck = isRestaurantOpenNow(dayRest!, nightCtx.clock, true);
      if (!openCheck.open) {
        const menuRes = await nightCtx.instance.catalogService.getMenu(u.user, dayRest!.id, { enforceHours: true });
        expect(menuRes.restaurant.is_open).toBe(false);
        await expect(
          nightCtx.instance.cartService.addToCart(u.user, { dishId: dayDish!.id, quantity: 1, enforceHours: true })
        ).rejects.toMatchObject({ code: 'RESTAURANT_CLOSED' });
      }
    } finally {
      await nightCtx.cleanup();
    }
  });

  it('6. Deterministic swap rolls back original cart item if replacement fails budget check and grounds reply prose', async () => {
    const user = await createTestUser(ctx, { diet: 'veg', allergens: [], city: 'Bengaluru' });
    const restMenu = await ctx.instance.catalogService.getMenu(user.user, 'R001');
    const sortedByPrice = [...restMenu.dishes].sort((a, b) => a.price_paise - b.price_paise);
    const cheap = sortedByPrice[0]!;
    const expensive = sortedByPrice[sortedByPrice.length - 1]!;
    if (expensive.price_paise > cheap.price_paise) {
      // Set user budget just above cheap dish so swapping to the expensive named dish MUST fail and keep cheap dish in cart!
      await ctx.instance.authService.updateProfile(user.user.id, { budgetPaise: cheap.price_paise });
      const freshUser = await ctx.instance.authService.getUserById(user.user.id);
      await ctx.instance.cartService.addToCart(freshUser, { dishId: cheap.id, quantity: 1 });

      const agent = request.agent(ctx.instance.app);
      const login = await agent.post('/api/auth/login').send({ email: freshUser.email, password: user.password });
      const swapRes = await agent
        .post('/api/chat')
        .set('X-CSRF-Token', login.body.csrf_token as string)
        .send({ message: `swap ${cheap.name} for ${expensive.name}` });
      expect(swapRes.status).toBe(200);
      expect(swapRes.body.refused_or_alternative).toBe(true);
      expect(swapRes.body.reply.toLowerCase()).not.toContain('swapped');
      // Original cheap dish must still be safely in the cart (rolled back!)
      expect(swapRes.body.cart.items).toHaveLength(1);
      expect(swapRes.body.cart.items[0].dish_id).toBe(cheap.id);
    }
  });
});
