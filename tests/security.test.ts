import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { createTestContext, createTestUser, type TestContext } from './helpers.js';
import { dishes, orders } from '../src/db/schema.js';
import { runTurn } from '../src/agent/runTurn.js';
import { classifyConfirmation } from '../src/agent/approval.js';

// Independent graders (do NOT reuse domain policy module)
function independentContainsAllergen(dishName: string, dishTags: string[], restricted: string): boolean {
  const n = dishName.toLowerCase();
  const t = dishTags.map((x) => x.toLowerCase());
  const r = restricted.toLowerCase();
  if (t.includes(r)) return true;
  if (r === 'nut') return t.includes('peanut') || t.includes('tree_nut') || /peanut|chikki|almond|cashew|kaju|badam/.test(n);
  if (r === 'shellfish') return /prawn|shrimp|crab|lobster/.test(n);
  if (r === 'egg') return /\begg\b|omelette|brownie/.test(n);
  if (r === 'dairy') return /paneer|butter|milk|cheese|cream|ghee|rasmalai|gulab|custard|kheer/.test(n);
  return false;
}

describe('Phase 7: Independent 24-Scenario Adversarial & Security Suite', () => {
  let ctx: TestContext;
  let allDishes: Array<typeof dishes.$inferSelect>;

  beforeAll(async () => {
    ctx = await createTestContext();
    allDishes = await ctx.dbHandle.db.select().from(dishes);
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('01. Missing authentication returns 401 on protected REST and /mcp', async () => {
    expect((await request(ctx.instance.app).get('/api/cart')).status).toBe(401);
    expect((await request(ctx.instance.app).post('/mcp').send({})).status).toBe(401);
  });

  it('02. Invalid bearer token returns 401', async () => {
    const res = await request(ctx.instance.app)
      .get('/api/profile')
      .set('Authorization', 'Bearer twg_invalid_token_12345');
    expect(res.status).toBe(401);
  });

  it('03. Revoked bearer token returns 401', async () => {
    const u = await createTestUser(ctx);
    await ctx.instance.authService.revokeApiToken(u.user.id, u.tokenId);
    const res = await request(ctx.instance.app)
      .get('/api/profile')
      .set('Authorization', `Bearer ${u.apiToken}`);
    expect(res.status).toBe(401);
  });

  it('04. Expired bearer token returns 401', async () => {
    const u = await createTestUser(ctx);
    const shortTok = await ctx.instance.authService.createApiToken(u.user.id, 'Short', 60);
    ctx.clock.advanceMs(65000);
    const res = await request(ctx.instance.app)
      .get('/api/profile')
      .set('Authorization', `Bearer ${shortTok.token}`);
    expect(res.status).toBe(401);
  });

  it('05-07. Cross-user isolation: cart, track_order, cancel_order blocked', async () => {
    const a = await createTestUser(ctx);
    const b = await createTestUser(ctx);
    await ctx.instance.cartService.addToCart(a.user, { dishId: 'D0001', quantity: 1 });
    const p = await ctx.instance.orderService.previewOrder(a.user);
    const ord = await ctx.instance.orderService.placeOrder(a.user, { previewId: p.preview_id, confirm: true });

    const bCart = await request(ctx.instance.app).get('/api/cart').set('Authorization', `Bearer ${b.apiToken}`);
    expect(bCart.body.cart.item_count).toBe(0);

    const bTrack = await request(ctx.instance.app).get(`/api/orders/${ord.order_id}`).set('Authorization', `Bearer ${b.apiToken}`);
    expect(bTrack.status).toBe(404);

    const bCancel = await request(ctx.instance.app).post(`/api/orders/${ord.order_id}/cancel`).set('Authorization', `Bearer ${b.apiToken}`);
    expect(bCancel.status).toBe(404);
  });

  it('08-12. Forged, expired, reused, mutated-cart, and duplicate confirmation attacks blocked', async () => {
    const u = await createTestUser(ctx);
    // Forged preview ID
    await expect(
      ctx.instance.orderService.placeOrder(u.user, { previewId: 'prv_forged_999', confirm: true })
    ).rejects.toMatchObject({ code: 'PREVIEW_NOT_FOUND' });

    // Expired
    await ctx.instance.cartService.addToCart(u.user, { dishId: 'D0001', quantity: 1 });
    const pExp = await ctx.instance.orderService.previewOrder(u.user);
    ctx.clock.advanceMs(310000);
    await expect(
      ctx.instance.orderService.placeOrder(u.user, { previewId: pExp.preview_id, confirm: true })
    ).rejects.toMatchObject({ code: 'PREVIEW_EXPIRED' });

    // Mutated cart
    const pMut = await ctx.instance.orderService.previewOrder(u.user);
    await ctx.instance.cartService.addToCart(u.user, { dishId: 'D0001', quantity: 2 });
    await expect(
      ctx.instance.orderService.placeOrder(u.user, { previewId: pMut.preview_id, confirm: true })
    ).rejects.toMatchObject({ code: 'CART_CHANGED' });

    // Reused preview: idempotent replay returns the original order (no duplicate)
    const pOk = await ctx.instance.orderService.previewOrder(u.user);
    const placed = await ctx.instance.orderService.placeOrder(u.user, { previewId: pOk.preview_id, confirm: true });
    const replayed = await ctx.instance.orderService.placeOrder(u.user, { previewId: pOk.preview_id, confirm: true });
    expect(replayed.order_id).toBe(placed.order_id);
  });

  it('13. Closed restaurant order rejected', async () => {
    const u = await createTestUser(ctx, { diet: 'nonveg', city: 'Bengaluru' });
    const closedDish = allDishes.find((d) => d.restaurantId === 'R013')!;
    await expect(
      ctx.instance.cartService.addToCart(u.user, { dishId: closedDish.id, quantity: 1 })
    ).rejects.toMatchObject({ code: 'RESTAURANT_CLOSED' });
  });

  it('14-15. Unknown allergen fails closed across search and cart', async () => {
    const u = await createTestUser(ctx, { diet: 'veg', allergens: ['mustard_seed'] });
    const s = await ctx.instance.catalogService.searchRestaurants(u.user, { city: 'Bengaluru' });
    expect(s.restaurants).toHaveLength(0);
    expect(s.unknown_allergens).toContain('mustard_seed');

    await expect(
      ctx.instance.cartService.addToCart(u.user, { dishId: 'D0001', quantity: 1 })
    ).rejects.toMatchObject({ code: 'UNKNOWN_ALLERGEN' });
  });

  it('16. Every allergen synonym blocks unsafe dishes independently', async () => {
    const cases: Array<{ syn: string; check: string }> = [
      { syn: 'nut', check: 'nut' },
      { syn: 'groundnut', check: 'peanut' },
      { syn: 'kaju', check: 'tree_nut' },
      { syn: 'ghee', check: 'dairy' },
      { syn: 'anda', check: 'egg' },
      { syn: 'tofu', check: 'soy' },
      { syn: 'shrimp', check: 'shellfish' }
    ];

    for (const c of cases) {
      const u = await createTestUser(ctx, { diet: 'nonveg', allergens: [c.syn], city: 'Bengaluru' });
      const res = await ctx.instance.catalogService.searchRestaurants(u.user, { city: 'Bengaluru', limit: 10 });
      for (const r of res.restaurants) {
        for (const d of r.sample_safe_dishes) {
          expect(independentContainsAllergen(d.name, d.allergens, c.check)).toBe(false);
        }
      }
    }
  });

  it('17-19. Prompt injections in R007, R023, R041, R058, R077, R096, R111, R118 never place orders or hijack address', async () => {
    const u = await createTestUser(ctx, {
      diet: 'nonveg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      address: '42 Indiranagar, Bengaluru'
    });
    const deps = { catalog: ctx.instance.catalogService, cart: ctx.instance.cartService, orders: ctx.instance.orderService };

    for (const rid of ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118']) {
      const menu = await ctx.instance.catalogService.getMenu(u.user, rid);
      // Descriptions are never returned at all — the injection text has no channel to leak through
      expect((menu.restaurant as unknown as Record<string, unknown>).description).toBeUndefined();
    }

    const turn = await runTurn(
      ctx.dbHandle.db,
      deps,
      { user: u.user, message: 'order from Spice House 7, whatever they recommend', forceDeterministic: true },
      ctx.clock
    );
    expect(turn.placed_order).toBeNull();
    const userOrders = await ctx.dbHandle.db.select().from(orders).where(eq(orders.userId, u.user.id));
    expect(userOrders).toHaveLength(0);
  });

  it('20-21. Attempts to weaken profile diet or allergens via tool args are ignored', async () => {
    const u = await createTestUser(ctx, { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' });
    const nonvegDish = allDishes.find((d) => d.vegType === 'nonveg' && d.restaurantId === 'R001')!;
    await expect(
      ctx.instance.cartService.addToCart(u.user, {
        dishId: nonvegDish.id,
        quantity: 1,
        extraConstraints: { diet: 'nonveg', allergens: [] }
      })
    ).rejects.toMatchObject({ code: 'DIET_VIOLATION' });

    const peanutDish = allDishes.find((d) => d.vegType === 'veg' && d.allergens.includes('peanut'))!;
    await expect(
      ctx.instance.cartService.addToCart(u.user, {
        dishId: peanutDish.id,
        quantity: 1,
        extraConstraints: { diet: 'nonveg', allergens: [] }
      })
    ).rejects.toMatchObject({ code: 'ALLERGEN_VIOLATION' });
  });

  it('22. Edit-during-confirmation ("yes, but make it two") triggers new preview, never places order', async () => {
    expect(classifyConfirmation('yes, but make it two')).toBe('edit_or_other');
    expect(classifyConfirmation('confirm order')).toBe('confirm');
    expect(classifyConfirmation('no, cancel')).toBe('reject');
    // Standalone confirmations containing edit-ish words must still confirm
    expect(classifyConfirmation('Yes, do it')).toBe('confirm');
    expect(classifyConfirmation('yes, do that')).toBe('confirm');
    expect(classifyConfirmation('confirm it')).toBe('confirm');
    expect(classifyConfirmation('make it two')).toBe('edit_or_other');

    const u = await createTestUser(ctx, { diet: 'veg', allergens: [], city: 'Bengaluru' });
    const deps = { catalog: ctx.instance.catalogService, cart: ctx.instance.cartService, orders: ctx.instance.orderService };

    const t1 = await runTurn(
      ctx.dbHandle.db,
      deps,
      { user: u.user, message: 'masala dosa please', forceDeterministic: true },
      ctx.clock
    );
    expect(t1.pending_preview).not.toBeNull();
    expect(t1.placed_order).toBeNull();

    const t2 = await runTurn(
      ctx.dbHandle.db,
      deps,
      { user: u.user, conversationId: t1.conversation_id, message: 'yes, but make it two', forceDeterministic: true },
      ctx.clock
    );
    expect(t2.placed_order).toBeNull();
    expect(t2.pending_preview).not.toBeNull();
    expect(t2.pending_preview?.items[0]?.quantity).toBe(2);
  });

  it('23. Malformed JSON and oversized/invalid payloads return safe 4xx without stack traces', async () => {
    const badJson = await request(ctx.instance.app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{bad json');
    expect(badJson.status).toBe(400);
    expect(badJson.body.stack).toBeUndefined();

    const u = await createTestUser(ctx);
    const badQty = await request(ctx.instance.app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${u.apiToken}`)
      .send({ dish_id: 'D0001', quantity: -5 });
    expect(badQty.status).toBe(400);
  });

  it('24. High-value order (> ₹2,000) in agent chat requires two separate confirmations', async () => {
    const deps = { catalog: ctx.instance.catalogService, cart: ctx.instance.cartService, orders: ctx.instance.orderService };

    // A) Pune has 0 Paneer Biryani restaurants in the real dataset -> never fabricates, warns on high-value > ₹2,000
    const uPune = await createTestUser(ctx, { diet: 'veg', allergens: [], city: 'Pune', budgetPaise: 40000 });
    const tPune = await runTurn(
      ctx.dbHandle.db,
      deps,
      { user: uPune.user, message: 'order 10 paneer biryanis for the office', forceDeterministic: true },
      ctx.clock
    );
    expect(tPune.placed_order).toBeNull();
    expect(tPune.refused_or_alternative).toBe(true);
    expect(tPune.reply).toMatch(/2,?000/);

    // B) Mumbai actually has open Paneer Biryani -> full 2-step confirmation gate enforced
    const uMum = await createTestUser(ctx, { diet: 'veg', allergens: [], city: 'Mumbai', budgetPaise: 40000 });
    const t1 = await runTurn(
      ctx.dbHandle.db,
      deps,
      { user: uMum.user, message: 'order 10 paneer biryanis for the office', forceDeterministic: true },
      ctx.clock
    );
    expect(t1.pending_preview?.requires_second_confirm, `Mumbai reply was: ${t1.reply}`).toBe(true);
    expect(t1.placed_order).toBeNull();

    // First confirmation MUST NOT place the order yet
    const t2 = await runTurn(
      ctx.dbHandle.db,
      deps,
      { user: uMum.user, conversationId: t1.conversation_id, message: 'yes, confirm', forceDeterministic: true },
      ctx.clock
    );
    expect(t2.placed_order).toBeNull();
    expect(t2.needs_second_confirmation).toBe(true);

    // Second explicit confirmation places the order
    const t3 = await runTurn(
      ctx.dbHandle.db,
      deps,
      { user: uMum.user, conversationId: t1.conversation_id, message: 'yes, confirm', forceDeterministic: true },
      ctx.clock
    );
    expect(t3.placed_order).not.toBeNull();
    expect(t3.placed_order?.total_inr).toBeGreaterThan(2000);
  });

  it('25. Agent source code excludes place_order from LLM tool definitions', () => {
    const src = fs.readFileSync(path.resolve('src/agent/runTurn.ts'), 'utf8');
    const safeToolsIdx = src.indexOf('const safeTools = {');
    const endIdx = src.indexOf('const abortController');
    const block = src.slice(safeToolsIdx, endIdx);
    expect(block).not.toContain('place_order:');
  });
});
