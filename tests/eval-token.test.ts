import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import request from 'supertest';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createTestContext, type TestContext } from './helpers.js';

describe('Official Contract: POST /api/eval/token -> /mcp Integration & G3 SSE Stream', () => {
  let ctx: TestContext;
  let server: http.Server;
  let baseUrl: string;
  let mcpUrl: URL;

  beforeAll(async () => {
    ctx = await createTestContext();
    server = http.createServer(ctx.instance.app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
    mcpUrl = new URL(`${baseUrl}/mcp`);
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await ctx.cleanup();
  });

  it('1. Exact POST /api/eval/token contract returns strictly { token } and accepts all official diets', async () => {
    for (const diet of ['veg', 'jain', 'eggetarian', 'nonveg'] as const) {
      const res = await request(ctx.instance.app)
        .post('/api/eval/token')
        .send({
          diet,
          allergens: diet === 'veg' ? ['peanut'] : [],
          city: 'Bengaluru',
          budget: 500
        });
      expect(res.status).toBe(200);
      expect(Object.keys(res.body)).toEqual(['token']);
      expect(typeof res.body.token).toBe('string');
      expect((res.body.token as string).length).toBeGreaterThan(20);

      // Verify profile persistence & dataset-derived coordinates without needing browser signup
      const me = await request(ctx.instance.app)
        .get('/api/profile')
        .set('Authorization', `Bearer ${res.body.token}`);
      expect(me.status).toBe(200);
      const expectedDiet = diet === 'eggetarian' ? 'egg' : diet;
      expect(me.body.user.diet).toBe(expectedDiet);
      expect(me.body.user.city).toBe('Bengaluru');
      expect(me.body.user.budgetPaise).toBe(50000);
      expect(typeof me.body.user.addressLat).toBe('number');
      expect(typeof me.body.user.addressLng).toBe('number');
    }
  });

  it('2. Rejects invalid diets, unknown cities, and invalid budgets cleanly', async () => {
    const badDiet = await request(ctx.instance.app)
      .post('/api/eval/token')
      .send({ diet: 'keto', allergens: [], city: 'Bengaluru', budget: 500 });
    expect(badDiet.status).toBe(400);

    const badCity = await request(ctx.instance.app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: [], city: 'Atlantis', budget: 500 });
    expect(badCity.status).toBe(400);

    const badBudget = await request(ctx.instance.app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: -50 });
    expect(badBudget.status).toBe(400);

    const badAllergens = await request(ctx.instance.app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: 'peanut', city: 'Bengaluru' });
    expect(badAllergens.status).toBe(400);
  });

  it('3. Repeated calls create fresh isolated users whose /mcp tokens cannot access each other', async () => {
    // Identical repeated payloads must still create two distinct fresh users & tokens
    const rSame1 = await request(ctx.instance.app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
    const rSame2 = await request(ctx.instance.app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
    expect(rSame1.status).toBe(200);
    expect(rSame2.status).toBe(200);
    expect(rSame1.body.token).not.toBe(rSame2.body.token);
    const me1 = await request(ctx.instance.app).get('/api/profile').set('Authorization', `Bearer ${rSame1.body.token}`);
    const me2 = await request(ctx.instance.app).get('/api/profile').set('Authorization', `Bearer ${rSame2.body.token}`);
    expect(me1.body.user.id).not.toBe(me2.body.user.id);

    const rA = await request(ctx.instance.app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
    const rB = await request(ctx.instance.app)
      .post('/api/eval/token')
      .send({ diet: 'nonveg', allergens: [], city: 'Mumbai', budget: 800 });

    const tokenA = rA.body.token as string;
    const tokenB = rB.body.token as string;
    expect(tokenA).not.toBe(tokenB);

    const transportA = new StreamableHTTPClientTransport(mcpUrl, {
      requestInit: { headers: { Authorization: `Bearer ${tokenA}` } }
    });
    const transportB = new StreamableHTTPClientTransport(mcpUrl, {
      requestInit: { headers: { Authorization: `Bearer ${tokenB}` } }
    });
    const clientA = new Client({ name: 'eval-harness-a', version: '1.0.0' });
    const clientB = new Client({ name: 'eval-harness-b', version: '1.0.0' });
    await clientA.connect(transportA);
    await clientB.connect(transportB);

    try {
      // User A adds D0001 (₹343 <= ₹500 budget, veg, no peanut) via /mcp without browser login
      const addA = await clientA.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 1 } });
      expect(addA.isError).toBeFalsy();

      // User B's cart via /mcp MUST remain empty
      const cartB = await clientB.callTool({ name: 'view_cart', arguments: {} });
      expect((cartB.structuredContent as { cart: { item_count: number } }).cart.item_count).toBe(0);

      // User A previews & places order
      const prevA = await clientA.callTool({ name: 'preview_order', arguments: {} });
      const previewId = (prevA.structuredContent as { preview: { preview_id: string } }).preview.preview_id;
      const ordA = await clientA.callTool({
        name: 'place_order',
        arguments: { preview_id: previewId, confirm: true }
      });
      const orderId = (ordA.structuredContent as { order: { order_id: string } }).order.order_id;
      expect(orderId).toMatch(/^ord_/);

      // User B cannot track or stream User A's order
      const trackB = await clientB.callTool({ name: 'track_order', arguments: { order_id: orderId } });
      expect(trackB.isError).toBe(true);

      const streamB = await request(ctx.instance.app)
        .get(`/api/orders/${orderId}/stream`)
        .set('Authorization', `Bearer ${tokenB}`);
      expect(streamB.status).toBe(404);

      // User A CAN cancel and receive terminal SSE status event cleanly
      const cancelA = await clientA.callTool({
        name: 'cancel_order',
        arguments: { order_id: orderId, reason: 'Eval done' }
      });
      expect((cancelA.structuredContent as { order: { status: string } }).order.status).toBe('CANCELLED');

      const streamA = await request(ctx.instance.app)
        .get(`/api/orders/${orderId}/stream`)
        .set('Authorization', `Bearer ${tokenA}`);
      expect(streamA.status).toBe(200);
      expect(streamA.headers['content-type']).toContain('text/event-stream');
      expect(streamA.text).toContain('CANCELLED');
    } finally {
      await clientA.close();
      await clientB.close();
    }
  });
});
