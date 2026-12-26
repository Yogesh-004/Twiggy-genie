import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createTestContext, type TestContext } from './helpers.js';

function parseSse(raw: string): Array<{ event: string; data: Record<string, unknown> }> {
  const out: Array<{ event: string; data: Record<string, unknown> }> = [];
  for (const block of raw.split(/\n\n+/)) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    let event = 'message';
    const dataLines: string[] = [];
    for (const line of trimmed.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length > 0) {
      out.push({ event, data: JSON.parse(dataLines.join('\n')) as Record<string, unknown> });
    }
  }
  return out;
}

describe('G1 Streaming Chat SSE, G3 Live Order SSE Isolation & M4 Deterministic Swap', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestContext();
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('G1: POST /api/chat/stream enforces CSRF and emits trace, delta, and done SSE events', async () => {
    const agent = request.agent(ctx.instance.app);
    const signup = await agent.post('/api/auth/signup').send({
      email: 'stream.tester@example.com',
      password: 'Password!123',
      name: 'Stream Tester',
      city: 'Bengaluru',
      diet: 'veg',
      allergens: ['peanut']
    });
    expect(signup.status).toBe(201);
    const csrf = signup.body.csrf_token as string;

    // Without CSRF -> rejected with 403
    const denied = await agent.post('/api/chat/stream').send({ message: 'order something spicy under 300' });
    expect(denied.status).toBe(403);

    // With valid CSRF -> real text/event-stream with trace + delta + done
    const streamRes = await agent
      .post('/api/chat/stream')
      .set('X-CSRF-Token', csrf)
      .send({ message: 'order something spicy under 300' })
      .buffer(true)
      .parse((res, cb) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          data += chunk;
        });
        res.on('end', () => cb(null, data));
      });

    expect(streamRes.status).toBe(200);
    expect(String(streamRes.headers['content-type'])).toContain('text/event-stream');

    const events = parseSse(String(streamRes.body));
    const names = events.map((e) => e.event);
    expect(names).toContain('trace');
    expect(names).toContain('delta');
    expect(names[names.length - 1]).toBe('done');

    const doneEvt = events.find((e) => e.event === 'done')!;
    expect(doneEvt.data.ok).toBe(true);
    // Must NEVER auto-place an order
    expect(doneEvt.data.placed_order).toBeNull();
    const assembled = events
      .filter((e) => e.event === 'delta')
      .map((e) => String(e.data.text ?? ''))
      .join('');
    expect(assembled.trim()).toBe(String(doneEvt.data.reply ?? '').trim());
  });

  it('M4: swaps a spicy paneer dish for a strictly less-spicy safe dish at the same restaurant and re-previews', async () => {
    const agent = request.agent(ctx.instance.app);
    const signup = await agent.post('/api/auth/signup').send({
      email: 'swap.tester@example.com',
      password: 'Password!123',
      name: 'Swap Tester',
      city: 'Bengaluru',
      diet: 'veg',
      allergens: []
    });
    expect(signup.status).toBe(201);
    const csrf = signup.body.csrf_token as string;

    // Empty cart swap asks one clarifying question
    const emptySwap = await agent
      .post('/api/chat')
      .set('X-CSRF-Token', csrf)
      .send({ message: 'swap the paneer for something less spicy' });
    expect(emptySwap.status).toBe(200);
    expect(emptySwap.body.needs_clarification).toBe(true);
    expect(emptySwap.body.placed_order).toBeNull();

    // Find a restaurant in Bengaluru with a high-spice paneer dish AND a strictly lower-spice safe veg dish
    const allRests = await agent.get('/api/restaurants?city=Bengaluru&limit=30');
    let chosenDishId: string | null = null;
    let chosenRestId: string | null = null;
    let chosenSpice = 0;

    for (const r of allRests.body.restaurants as Array<{ id: string }>) {
      const m = await agent.get(`/api/restaurants/${r.id}/menu`);
      const dishes = m.body.dishes as Array<{ id: string; name: string; spice_level: number; safe_for_user: boolean }>;
      const spicyPaneer = dishes.find((d) => /paneer/i.test(d.name) && d.spice_level >= 3 && d.safe_for_user);
      const milder = spicyPaneer
        ? dishes.find((d) => d.id !== spicyPaneer.id && d.spice_level < spicyPaneer.spice_level && d.safe_for_user)
        : undefined;
      if (spicyPaneer && milder) {
        chosenDishId = spicyPaneer.id;
        chosenRestId = r.id;
        chosenSpice = spicyPaneer.spice_level;
        break;
      }
    }

    expect(chosenDishId).toBeTruthy();
    expect(chosenRestId).toBeTruthy();

    // Add spicy paneer (qty 2) to cart
    const added = await agent
      .post('/api/cart/items')
      .set('X-CSRF-Token', csrf)
      .send({ dish_id: chosenDishId, quantity: 2 });
    expect(added.status).toBe(200);

    // Ask to swap paneer for something less spicy
    const swapped = await agent
      .post('/api/chat')
      .set('X-CSRF-Token', csrf)
      .send({ message: 'swap the paneer for something less spicy' });
    expect(swapped.status).toBe(200);
    expect(swapped.body.placed_order).toBeNull();
    expect(swapped.body.needs_confirmation).toBe(true);
    expect(swapped.body.pending_preview).toBeTruthy();
    expect(swapped.body.cart.items.length).toBe(1);
    expect(swapped.body.cart.items[0].dish_id).not.toBe(chosenDishId);
    expect(swapped.body.cart.items[0].quantity).toBe(2);

    // Confirm replacement dish is strictly less spicy in the restaurant's menu
    const menuAfter = await agent.get(`/api/restaurants/${chosenRestId}/menu`);
    const replacementDish = (menuAfter.body.dishes as Array<{ id: string; spice_level: number }>).find(
      (d) => d.id === swapped.body.cart.items[0].dish_id
    );
    expect(replacementDish).toBeTruthy();
    expect(replacementDish!.spice_level).toBeLessThan(chosenSpice);
  });

  it('G3: isolates /api/orders/:id/stream SSE endpoint strictly to the owning user', async () => {
    const agentA = request.agent(ctx.instance.app);
    const agentB = request.agent(ctx.instance.app);

    const signupA = await agentA.post('/api/auth/signup').send({
      email: 'sse.a@example.com',
      password: 'Password!123',
      name: 'User A',
      city: 'Bengaluru',
      diet: 'veg',
      allergens: []
    });
    const signupB = await agentB.post('/api/auth/signup').send({
      email: 'sse.b@example.com',
      password: 'Password!123',
      name: 'User B',
      city: 'Bengaluru',
      diet: 'veg',
      allergens: []
    });

    const csrfA = signupA.body.csrf_token as string;
    const rests = await agentA.get('/api/restaurants?city=Bengaluru&limit=1');
    const restId = rests.body.restaurants[0].id as string;
    const menu = await agentA.get(`/api/restaurants/${restId}/menu`);
    const dishId = menu.body.dishes[0].id as string;

    await agentA.post('/api/cart/items').set('X-CSRF-Token', csrfA).send({ dish_id: dishId, quantity: 1 });
    const prev = await agentA.post('/api/orders/preview').set('X-CSRF-Token', csrfA).send({});
    const placed = await agentA
      .post('/api/orders')
      .set('X-CSRF-Token', csrfA)
      .send({ preview_id: prev.body.preview.preview_id, confirm: true });
    expect(placed.status).toBe(201);
    const orderId = placed.body.order.order_id as string;

    // Cancel immediately so SSE closes cleanly right after emitting initial status
    await agentA.post(`/api/orders/${orderId}/cancel`).set('X-CSRF-Token', csrfA).send({ reason: 'SSE test' });

    // Owner receives terminal SSE status event
    const streamA = await agentA
      .get(`/api/orders/${orderId}/stream`)
      .buffer(true)
      .parse((res, cb) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          data += chunk;
        });
        res.on('end', () => cb(null, data));
      });
    expect(streamA.status).toBe(200);
    expect(String(streamA.headers['content-type'])).toContain('text/event-stream');
    const eventsA = parseSse(String(streamA.body));
    expect(eventsA.length).toBeGreaterThanOrEqual(1);
    expect(eventsA[0]!.event).toBe('status');
    expect(eventsA[0]!.data.order_id).toBe(orderId);
    expect(eventsA[0]!.data.status).toBe('CANCELLED');

    // Another user (User B) cannot subscribe to User A's order stream
    expect(signupB.status).toBe(201);
    const streamB = await agentB.get(`/api/orders/${orderId}/stream`);
    expect(streamB.status).toBe(404);
  });
});
