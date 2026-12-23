import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createTestContext, createTestUser, type TestContext } from './helpers.js';

describe('Phase 2 & 4: Authentication, User Isolation, Orders & Simulator', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestContext();
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('supports signup, login, HttpOnly cookies, CSRF enforcement, logout, and generic auth errors', async () => {
    const agent = request.agent(ctx.instance.app);
    const email = 'auth-user@example.com';

    const signup = await agent.post('/api/auth/signup').send({
      email,
      password: 'Password!234',
      name: 'Alice',
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru'
    });
    expect(signup.status).toBe(201);
    expect(signup.body.user.email).toBe(email);
    expect(signup.body.user.passwordHash).toBeUndefined();
    const csrf = signup.body.csrf_token as string;
    expect(csrf).toBeTruthy();

    const setCookies = signup.headers['set-cookie'] as unknown as string[];
    expect(setCookies.some((c) => c.toLowerCase().includes('httponly'))).toBe(true);

    // Mutation without CSRF token must be rejected (403)
    const noCsrf = await agent.patch('/api/profile').send({ city: 'Mumbai' });
    expect(noCsrf.status).toBe(403);

    // Mutation with CSRF succeeds
    const withCsrf = await agent
      .patch('/api/profile')
      .set('x-csrf-token', csrf)
      .send({ city: 'Mumbai' });
    expect(withCsrf.status).toBe(200);
    expect(withCsrf.body.user.city).toBe('Mumbai');

    // Wrong password returns generic error
    const badLogin = await request(ctx.instance.app)
      .post('/api/auth/login')
      .send({ email, password: 'WrongPassword!' });
    expect(badLogin.status).toBe(401);
    expect(badLogin.body.error.message).toBe('Invalid email or password.');

    // Non-existent email returns identical generic error
    const missingLogin = await request(ctx.instance.app)
      .post('/api/auth/login')
      .send({ email: 'nobody@example.com', password: 'WrongPassword!' });
    expect(missingLogin.status).toBe(401);
    expect(missingLogin.body.error.message).toBe('Invalid email or password.');

    // Logout revokes session
    const logout = await agent.post('/api/auth/logout').set('x-csrf-token', csrf);
    expect(logout.status).toBe(200);
    const afterLogout = await agent.get('/api/auth/me');
    expect(afterLogout.status).toBe(401);
  });

  it('enforces complete two-user isolation across carts, previews, and orders', async () => {
    const userA = await createTestUser(ctx, { diet: 'nonveg', city: 'Bengaluru' });
    const userB = await createTestUser(ctx, { diet: 'nonveg', city: 'Bengaluru' });

    await ctx.instance.cartService.addToCart(userA.user, { dishId: 'D0001', quantity: 1 });
    const previewA = await ctx.instance.orderService.previewOrder(userA.user);

    // User B cart must be empty
    const cartB = await ctx.instance.cartService.getCartView(userB.user);
    expect(cartB.item_count).toBe(0);

    // User B cannot place User A's preview
    await expect(
      ctx.instance.orderService.placeOrder(userB.user, { previewId: previewA.preview_id, confirm: true })
    ).rejects.toMatchObject({ code: 'PREVIEW_NOT_FOUND' });

    // User A places order
    const orderA = await ctx.instance.orderService.placeOrder(userA.user, {
      previewId: previewA.preview_id,
      confirm: true
    });
    expect(orderA.status).toBe('PLACED');

    // User B cannot track or cancel User A's order
    await expect(ctx.instance.orderService.trackOrder(userB.user.id, orderA.order_id)).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
    await expect(ctx.instance.orderService.cancelOrder(userB.user.id, orderA.order_id)).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
  });

  it('enforces preview expiry, cart hash mutation protection, single-use confirmation, and concurrent race safety', async () => {
    const user = await createTestUser(ctx, { diet: 'veg', city: 'Bengaluru' });

    // 1. Expired preview
    await ctx.instance.cartService.addToCart(user.user, { dishId: 'D0001', quantity: 1 });
    const expiredPreview = await ctx.instance.orderService.previewOrder(user.user);
    ctx.clock.advanceMs(301 * 1000);
    await expect(
      ctx.instance.orderService.placeOrder(user.user, { previewId: expiredPreview.preview_id, confirm: true })
    ).rejects.toMatchObject({ code: 'PREVIEW_EXPIRED' });

    // 2. Cart mutation after preview invalidates placement
    const mutPreview = await ctx.instance.orderService.previewOrder(user.user);
    await ctx.instance.cartService.addToCart(user.user, { dishId: 'D0001', quantity: 2 });
    await expect(
      ctx.instance.orderService.placeOrder(user.user, { previewId: mutPreview.preview_id, confirm: true })
    ).rejects.toMatchObject({ code: 'CART_CHANGED' });

    // 3. Concurrent double-order race: both calls return the SAME single order
    // (idempotent replay by preview — exactly one order is ever created)
    const racePreview = await ctx.instance.orderService.previewOrder(user.user);
    const [res1, res2] = await Promise.allSettled([
      ctx.instance.orderService.placeOrder(user.user, { previewId: racePreview.preview_id, confirm: true }),
      ctx.instance.orderService.placeOrder(user.user, { previewId: racePreview.preview_id, confirm: true })
    ]);
    expect(res1.status).toBe('fulfilled');
    expect(res2.status).toBe('fulfilled');
    const raceOrderId = (res1 as PromiseFulfilledResult<Awaited<ReturnType<typeof ctx.instance.orderService.placeOrder>>>).value.order_id;
    expect((res2 as PromiseFulfilledResult<Awaited<ReturnType<typeof ctx.instance.orderService.placeOrder>>>).value.order_id).toBe(raceOrderId);

    // 4. Reusing the preview returns the original order (safe retry), never a duplicate
    const replay = await ctx.instance.orderService.placeOrder(user.user, {
      previewId: racePreview.preview_id,
      confirm: true
    });
    expect(replay.order_id).toBe(raceOrderId);
    const allOrders = await ctx.instance.orderService.listOrders(user.user.id);
    expect(allOrders.filter((o) => o.order_id === raceOrderId)).toHaveLength(1);
  });

  it('requires separate second confirmation for orders strictly above ₹2,000', async () => {
    const user = await createTestUser(ctx, { diet: 'veg', city: 'Bengaluru' });
    // D0001 is ₹343 -> qty 7 = ₹2,401 (> ₹2,000)
    await ctx.instance.cartService.addToCart(user.user, {
      dishId: 'D0001',
      quantity: 7,
      ignoreBudgetCheck: true
    });
    const preview = await ctx.instance.orderService.previewOrder(user.user);
    expect(preview.requires_second_confirm).toBe(true);
    expect(preview.total_inr).toBe(2401);

    await expect(
      ctx.instance.orderService.placeOrder(user.user, {
        previewId: preview.preview_id,
        confirm: true,
        highValueConfirm: false
      })
    ).rejects.toMatchObject({ code: 'HIGH_VALUE_CONFIRMATION_REQUIRED' });

    const placed = await ctx.instance.orderService.placeOrder(user.user, {
      previewId: preview.preview_id,
      confirm: true,
      highValueConfirm: true
    });
    expect(placed.total_inr).toBe(2401);
  });

  it('progresses order lifecycle via persisted timestamps and enforces cancellation rules', async () => {
    const user = await createTestUser(ctx, { diet: 'veg', city: 'Bengaluru' });
    await ctx.instance.cartService.addToCart(user.user, { dishId: 'D0001', quantity: 1 });
    const preview = await ctx.instance.orderService.previewOrder(user.user);
    const order = await ctx.instance.orderService.placeOrder(user.user, {
      previewId: preview.preview_id,
      confirm: true
    });
    expect(order.status).toBe('PLACED');

    // Advance to ACCEPTED (cancellable)
    ctx.clock.advanceMs(12000);
    const accepted = await ctx.instance.orderService.trackOrder(user.user.id, order.order_id);
    expect(accepted.status).toBe('ACCEPTED');
    expect(accepted.cancellable).toBe(true);

    // Advance to PREPARING (NOT cancellable)
    ctx.clock.advanceMs(25000);
    const preparing = await ctx.instance.orderService.trackOrder(user.user.id, order.order_id);
    expect(preparing.status).toBe('PREPARING');
    expect(preparing.cancellable).toBe(false);

    await expect(ctx.instance.orderService.cancelOrder(user.user.id, order.order_id)).rejects.toMatchObject({
      code: 'ORDER_CANNOT_BE_CANCELLED'
    });

    // Advance to OUT_FOR_DELIVERY then DELIVERED
    ctx.clock.advanceMs(35000);
    expect((await ctx.instance.orderService.trackOrder(user.user.id, order.order_id)).status).toBe(
      'OUT_FOR_DELIVERY'
    );
    ctx.clock.advanceMs(65000);
    expect((await ctx.instance.orderService.trackOrder(user.user.id, order.order_id)).status).toBe('DELIVERED');

    // Separate cancellable order in PLACED state
    await ctx.instance.cartService.addToCart(user.user, { dishId: 'D0001', quantity: 1 });
    const p2 = await ctx.instance.orderService.previewOrder(user.user);
    const o2 = await ctx.instance.orderService.placeOrder(user.user, { previewId: p2.preview_id, confirm: true });
    const cancelled = await ctx.instance.orderService.cancelOrder(user.user.id, o2.order_id, 'Changed my mind');
    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled.cancel_reason).toBe('Changed my mind');
  });
});
