import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createTestContext, createTestUser, type TestContext } from './helpers.js';

describe('Order confirmation idempotency (safe retry after network failure)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestContext();
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('REST: replaying place_order with the same idempotency_key returns the same order, never a duplicate', async () => {
    const user = await createTestUser(ctx, { diet: 'nonveg', city: 'Bengaluru' });
    const auth = `Bearer ${user.apiToken}`;

    const add = await request(ctx.instance.app)
      .post('/api/cart/items')
      .set('Authorization', auth)
      .send({ dish_id: 'D0001', quantity: 1 });
    expect(add.status).toBe(200);

    const previewRes = await request(ctx.instance.app)
      .post('/api/orders/preview')
      .set('Authorization', auth)
      .send({});
    expect(previewRes.status).toBe(200);
    const previewId = previewRes.body.preview.preview_id as string;
    expect(previewId).toMatch(/^prv_/);

    const first = await request(ctx.instance.app)
      .post('/api/orders')
      .set('Authorization', auth)
      .send({ preview_id: previewId, confirm: true, idempotency_key: 'idem-rest-001' });
    expect(first.status).toBe(201);
    const orderId = first.body.order.order_id as string;
    expect(orderId).toMatch(/^ord_/);

    // Simulated retry after an ambiguous network failure (same key, same payload)
    const replay = await request(ctx.instance.app)
      .post('/api/orders')
      .set('Authorization', auth)
      .send({ preview_id: previewId, confirm: true, idempotency_key: 'idem-rest-001' });
    expect(replay.status).toBe(201);
    expect(replay.body.order.order_id).toBe(orderId);

    // Without the key, replaying the consumed preview still returns the original order
    const noKey = await request(ctx.instance.app)
      .post('/api/orders')
      .set('Authorization', auth)
      .send({ preview_id: previewId, confirm: true });
    expect(noKey.status).toBe(201);
    expect(noKey.body.order.order_id).toBe(orderId);

    const list = await request(ctx.instance.app).get('/api/orders').set('Authorization', auth);
    expect(list.status).toBe(200);
    expect(list.body.orders).toHaveLength(1);
  });

  it('Chat approval gate: replaying confirm_preview_id with the same idempotency_key returns the same order', async () => {
    const user = await createTestUser(ctx, { diet: 'nonveg', city: 'Bengaluru' });
    const auth = `Bearer ${user.apiToken}`;

    await request(ctx.instance.app)
      .post('/api/cart/items')
      .set('Authorization', auth)
      .send({ dish_id: 'D0001', quantity: 1 })
      .expect(200);

    const previewRes = await request(ctx.instance.app)
      .post('/api/orders/preview')
      .set('Authorization', auth)
      .send({});
    expect(previewRes.status).toBe(200);
    const previewId = previewRes.body.preview.preview_id as string;

    const payload = {
      message: 'Yes, confirm order',
      confirm_preview_id: previewId,
      high_value_confirm: false,
      idempotency_key: 'idem-chat-001'
    };

    const first = await request(ctx.instance.app).post('/api/chat').set('Authorization', auth).send(payload);
    expect(first.status).toBe(200);
    expect(first.body.placed_order).toBeTruthy();
    const orderId = first.body.placed_order.order_id as string;

    const replay = await request(ctx.instance.app).post('/api/chat').set('Authorization', auth).send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.placed_order?.order_id).toBe(orderId);

    const list = await request(ctx.instance.app).get('/api/orders').set('Authorization', auth);
    expect(list.body.orders).toHaveLength(1);
    expect(list.body.orders[0].order_id).toBe(orderId);
  });

  it('High-value: confirm+high_value_confirm flags in ONE call cannot place the order (server-side two-step)', async () => {
    const user = await createTestUser(ctx, { diet: 'veg', city: 'Bengaluru' });
    // 7 × D0001 (₹343) = ₹2,401 > ₹2,000
    await ctx.instance.cartService.addToCart(user.user, { dishId: 'D0001', quantity: 7, ignoreBudgetCheck: true });
    const preview = await ctx.instance.orderService.previewOrder(user.user);
    expect(preview.requires_second_confirm).toBe(true);

    // Single-call exploit attempt: both flags true at once must still refuse
    await expect(
      ctx.instance.orderService.placeOrder(user.user, {
        previewId: preview.preview_id,
        confirm: true,
        highValueConfirm: true
      })
    ).rejects.toMatchObject({ code: 'HIGH_VALUE_CONFIRMATION_REQUIRED' });
    expect(await ctx.instance.orderService.listOrders(user.user.id)).toHaveLength(0);

    // Separate second call (after the recorded first confirmation) may place it
    const placed = await ctx.instance.orderService.placeOrder(user.user, {
      previewId: preview.preview_id,
      confirm: true,
      highValueConfirm: true
    });
    expect(placed.total_inr).toBe(2401);
    expect(await ctx.instance.orderService.listOrders(user.user.id)).toHaveLength(1);
  });
});

describe('Bonus: Hinglish deterministic parsing + usual-order memory', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestContext();
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('understands a Hinglish request with moongfali allergen and adds a safe veg dish', async () => {
    const user = await createTestUser(ctx, { diet: 'veg', allergens: [], city: 'Pune' });
    const res = await request(ctx.instance.app)
      .post('/api/chat')
      .set('Authorization', `Bearer ${user.apiToken}`)
      .send({ message: 'Mujhe Pune mein veg khana chahiye, bina moongfali ke' });
    expect(res.status).toBe(200);
    const items = (res.body.cart?.items ?? []) as Array<{ allergens: string[] }>;
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(item.allergens).not.toContain('peanut');
    }
  });

  it('replies with the latest order for "order my usual again" without placing anything', async () => {
    const user = await createTestUser(ctx, { diet: 'nonveg', city: 'Bengaluru' });
    await ctx.instance.cartService.addToCart(user.user, { dishId: 'D0001', quantity: 1 });
    const preview = await ctx.instance.orderService.previewOrder(user.user);
    const order = await ctx.instance.orderService.placeOrder(user.user, {
      previewId: preview.preview_id,
      confirm: true
    });

    const res = await request(ctx.instance.app)
      .post('/api/chat')
      .set('Authorization', `Bearer ${user.apiToken}`)
      .send({ message: 'Order my usual again' });
    expect(res.status).toBe(200);
    expect(res.body.reply).toContain(order.restaurant_name);
    expect(res.body.reply.toLowerCase()).toContain('usual');
    expect(res.body.needs_clarification).toBe(true);
    // Suggestion only: still exactly one order
    expect(await ctx.instance.orderService.listOrders(user.user.id)).toHaveLength(1);
  });
});
