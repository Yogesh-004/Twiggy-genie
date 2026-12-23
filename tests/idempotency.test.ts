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

    // Without the key, the consumed preview still refuses (key is what dedupes)
    const noKey = await request(ctx.instance.app)
      .post('/api/orders')
      .set('Authorization', auth)
      .send({ preview_id: previewId, confirm: true });
    expect(noKey.status).toBe(409);
    expect(noKey.body.error.code).toBe('PREVIEW_ALREADY_USED');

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
});
