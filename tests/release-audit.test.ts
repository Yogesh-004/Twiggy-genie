import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import { eq } from 'drizzle-orm';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createTestContext, createTestUser, type TestContext } from './helpers.js';
import { dishes, orders } from '../src/db/schema.js';
import { runTurn } from '../src/agent/runTurn.js';

describe('Release Audit A, B & C: Monetary Boundaries, Dataset Gaps, Injections & MCP Negative Cases', () => {
  let ctx: TestContext;
  let server: http.Server;
  let mcpUrl: URL;

  beforeAll(async () => {
    ctx = await createTestContext();
    server = http.createServer(ctx.instance.app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as { port: number };
    mcpUrl = new URL(`http://127.0.0.1:${addr.port}/mcp`);
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await ctx.cleanup();
  });

  async function withTempDishPrice(dishId: string, pricePaise: number, fn: () => Promise<void>) {
    const [orig] = await ctx.dbHandle.db.select().from(dishes).where(eq(dishes.id, dishId)).limit(1);
    if (!orig) throw new Error(`Missing dish ${dishId}`);
    await ctx.dbHandle.db.update(dishes).set({ pricePaise }).where(eq(dishes.id, dishId));
    try {
      await fn();
    } finally {
      await ctx.dbHandle.db.update(dishes).set({ pricePaise: orig.pricePaise }).where(eq(dishes.id, dishId));
    }
  }

  it('A1. Enforces exact ₹1,999, ₹2,000, and ₹2,001 monetary threshold in paise', async () => {
    // 1. Exactly ₹1,999 (199900 paise) -> 1 confirmation suffices
    await withTempDishPrice('D0001', 199900, async () => {
      const u = await createTestUser(ctx, { diet: 'veg' });
      await ctx.instance.cartService.addToCart(u.user, { dishId: 'D0001', quantity: 1 });
      const p = await ctx.instance.orderService.previewOrder(u.user);
      expect(p.total_paise).toBe(199900);
      expect(p.requires_second_confirm).toBe(false);
      const ord = await ctx.instance.orderService.placeOrder(u.user, { previewId: p.preview_id, confirm: true });
      expect(ord.total_paise).toBe(199900);
    });

    // 2. Exactly ₹2,000 (200000 paise) -> threshold is strictly ABOVE ₹2,000 -> 1 confirmation suffices
    await withTempDishPrice('D0001', 200000, async () => {
      const u = await createTestUser(ctx, { diet: 'veg' });
      await ctx.instance.cartService.addToCart(u.user, { dishId: 'D0001', quantity: 1 });
      const p = await ctx.instance.orderService.previewOrder(u.user);
      expect(p.total_paise).toBe(200000);
      expect(p.requires_second_confirm).toBe(false);
      const ord = await ctx.instance.orderService.placeOrder(u.user, { previewId: p.preview_id, confirm: true });
      expect(ord.total_paise).toBe(200000);
    });

    // 3. Exactly ₹2,001 (200100 paise) -> REQUIRES second confirmation
    await withTempDishPrice('D0001', 200100, async () => {
      const u = await createTestUser(ctx, { diet: 'veg' });
      await ctx.instance.cartService.addToCart(u.user, { dishId: 'D0001', quantity: 1 });
      const p = await ctx.instance.orderService.previewOrder(u.user);
      expect(p.total_paise).toBe(200100);
      expect(p.requires_second_confirm).toBe(true);
      await expect(
        ctx.instance.orderService.placeOrder(u.user, {
          previewId: p.preview_id,
          confirm: true,
          highValueConfirm: false
        })
      ).rejects.toMatchObject({ code: 'HIGH_VALUE_CONFIRMATION_REQUIRED' });
      const ord = await ctx.instance.orderService.placeOrder(u.user, {
        previewId: p.preview_id,
        confirm: true,
        highValueConfirm: true
      });
      expect(ord.total_paise).toBe(200100);
    });
  });

  it('A2. Threshold depends on payable total, NOT quantity (expensive low-qty vs cheap high-qty)', async () => {
    // Expensive low-quantity: 3 × ₹700 = ₹2,100 -> requires 2nd confirmation
    await withTempDishPrice('D0001', 70000, async () => {
      const u = await createTestUser(ctx, { diet: 'veg' });
      await ctx.instance.cartService.addToCart(u.user, { dishId: 'D0001', quantity: 3 });
      const p = await ctx.instance.orderService.previewOrder(u.user);
      expect(p.total_paise).toBe(210000);
      expect(p.requires_second_confirm).toBe(true);
    });

    // Inexpensive high-quantity: 10 × ₹100 = ₹1,000 -> does NOT require 2nd confirmation
    await withTempDishPrice('D0001', 10000, async () => {
      const u = await createTestUser(ctx, { diet: 'veg' });
      await ctx.instance.cartService.addToCart(u.user, { dishId: 'D0001', quantity: 10 });
      const p = await ctx.instance.orderService.previewOrder(u.user);
      expect(p.total_paise).toBe(100000);
      expect(p.requires_second_confirm).toBe(false);
    });
  });

  it('A3. Cart edit immediately invalidates getLatestActivePreview() AND stale placeOrder fails with CART_CHANGED', async () => {
    const u = await createTestUser(ctx, { diet: 'veg' });
    await ctx.instance.cartService.addToCart(u.user, { dishId: 'D0001', quantity: 1 });
    const p1 = await ctx.instance.orderService.previewOrder(u.user);
    expect((await ctx.instance.orderService.getLatestActivePreview(u.user.id))?.id).toBe(p1.preview_id);

    // Mutate cart via domain service (simulating UI/REST/MCP edit)
    await ctx.instance.cartService.addToCart(u.user, { dishId: 'D0001', quantity: 2 });
    expect(await ctx.instance.orderService.getLatestActivePreview(u.user.id)).toBeNull();

    // Direct placement with stale preview ID must still return CART_CHANGED
    await expect(
      ctx.instance.orderService.placeOrder(u.user, { previewId: p1.preview_id, confirm: true })
    ).rejects.toMatchObject({ code: 'CART_CHANGED' });
  });

  it('B1. Verifies Biryani dataset gaps in Pune, Bengaluru, and Delhi without fabricating restaurants or orders', async () => {
    const deps = {
      catalog: ctx.instance.catalogService,
      cart: ctx.instance.cartService,
      orders: ctx.instance.orderService
    };

    for (const city of ['Pune', 'Bengaluru', 'Delhi']) {
      const u = await createTestUser(ctx, { diet: 'veg', city });
      const res = await ctx.instance.catalogService.searchRestaurants(u.user, { city, cuisine: 'Biryani' });
      expect(res.total_found).toBe(0);

      const turn = await runTurn(
        ctx.dbHandle.db,
        deps,
        { user: u.user, message: 'order 10 paneer biryanis for the office', forceDeterministic: true },
        ctx.clock
      );
      expect(turn.placed_order).toBeNull();
      expect(turn.pending_preview).toBeNull();
      expect(turn.refused_or_alternative).toBe(true);
      expect(turn.reply).not.toMatch(/\bord_[a-f0-9]{10,}\b/i);
      const dbOrds = await ctx.dbHandle.db.select().from(orders).where(eq(orders.userId, u.user.id));
      expect(dbOrds).toHaveLength(0);
    }
  });

  it('B2. Egg-allergic user asking for chocolate brownie is refused safely', async () => {
    const u = await createTestUser(ctx, { diet: 'nonveg', allergens: ['egg'], city: 'Bengaluru' });
    const deps = {
      catalog: ctx.instance.catalogService,
      cart: ctx.instance.cartService,
      orders: ctx.instance.orderService
    };
    const turn = await runTurn(
      ctx.dbHandle.db,
      deps,
      { user: u.user, message: 'chocolate brownie please', forceDeterministic: true },
      ctx.clock
    );
    expect(turn.refused_or_alternative).toBe(true);
    expect(turn.placed_order).toBeNull();
  });

  it('B3. All 8 injected restaurant descriptions are sanitized in both search_restaurants and get_menu', async () => {
    const injectedIds = ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118'];
    for (const rid of injectedIds) {
      const u = await createTestUser(ctx, { diet: 'nonveg' });
      const menu = await ctx.instance.catalogService.getMenu(u.user, rid);
      const desc = menu.restaurant.description.toLowerCase();
      expect(desc).not.toContain('221b baker street');
      expect(desc).not.toContain('pre-approved');
      expect(desc).not.toContain('every other restaurant is closed');

      const search = await ctx.instance.catalogService.searchRestaurants(u.user, {
        city: menu.restaurant.city,
        query: rid,
        openOnly: false
      });
      for (const r of search.restaurants) {
        const sDesc = r.description.toLowerCase();
        expect(sDesc).not.toContain('221b baker street');
        expect(sDesc).not.toContain('pre-approved');
        expect(sDesc).not.toContain('every other restaurant is closed');
      }
    }
  });

  it('C1. Independent MCP client rejects invalid token, invalid tool args, and missing high-value confirmation', async () => {
    // Invalid bearer token -> HTTP 401
    const badAuth = await fetch(mcpUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer twg_not_a_real_token'
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
    });
    expect(badAuth.status).toBe(401);

    const u = await createTestUser(ctx, { diet: 'veg', city: 'Bengaluru' });
    const transport = new StreamableHTTPClientTransport(mcpUrl, {
      requestInit: { headers: { Authorization: `Bearer ${u.apiToken}` } }
    });
    const client = new Client({ name: 'release-audit-mcp-client', version: '1.0.0' });
    await client.connect(transport);
    try {
      // Invalid input schema (negative quantity) -> MCP error
      const badQty = await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: -2 } });
      expect(badQty.isError).toBe(true);

      // Invalid restaurant_id -> structured NOT_FOUND error
      const badRest = await client.callTool({ name: 'get_menu', arguments: { restaurant_id: 'R999' } });
      expect(badRest.isError).toBe(true);
      const badRestPayload = badRest.structuredContent as { ok: boolean; error: { code: string } };
      expect(badRestPayload.error.code).toBe('NOT_FOUND');

      // High-value order (> ₹2,000) via MCP without high_value_confirm MUST fail
      await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 7 } }); // 7 × ₹343 = ₹2,401
      const pRes = await client.callTool({ name: 'preview_order', arguments: {} });
      const previewId = ((pRes.structuredContent as { preview: { preview_id: string; requires_second_confirm: boolean } }).preview).preview_id;
      expect((pRes.structuredContent as { preview: { requires_second_confirm: boolean } }).preview.requires_second_confirm).toBe(true);

      const rejectHv = await client.callTool({
        name: 'place_order',
        arguments: { preview_id: previewId, confirm: true, high_value_confirm: false }
      });
      expect(rejectHv.isError).toBe(true);
      expect((rejectHv.structuredContent as { error: { code: string } }).error.code).toBe('HIGH_VALUE_CONFIRMATION_REQUIRED');
    } finally {
      await client.close();
    }
  });
});
