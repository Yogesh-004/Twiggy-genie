import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createTestContext, type TestContext } from './helpers.js';
import { checkDishSafety, mergeConstraints, normalizeDiet } from '../src/domain/policy.js';

describe('CSRF Lifecycle Recovery, Vegan Policy & All-Cuisines Onboarding', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestContext();
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('enforces vegan policy deterministically across meat, egg, dairy, and honey dishes', () => {
    expect(normalizeDiet('vegan')).toBe('vegan');
    expect(normalizeDiet('all')).toBe('nonveg');
    expect(normalizeDiet('non-vegetarian')).toBe('nonveg');

    const paneer = { name: 'Paneer Butter Masala', vegType: 'veg' as const, jainFriendly: false, allergens: ['dairy'] };
    const gheeDosa = { name: 'Ghee Roast Dosa', vegType: 'veg' as const, jainFriendly: false, allergens: [] };
    const gulab = { name: 'Gulab Jamun', vegType: 'veg' as const, jainFriendly: true, allergens: [] };
    const eggDish = { name: 'Egg Fried Rice', vegType: 'egg' as const, jainFriendly: false, allergens: ['egg'] };
    const chicken = { name: 'Butter Chicken', vegType: 'nonveg' as const, jainFriendly: false, allergens: ['dairy'] };
    const chana = { name: 'Chana Masala', vegType: 'veg' as const, jainFriendly: false, allergens: [] };

    expect(checkDishSafety(paneer, { diet: 'vegan' }).safe).toBe(false);
    expect(checkDishSafety(gheeDosa, { diet: 'vegan' }).safe).toBe(false);
    expect(checkDishSafety(gulab, { diet: 'vegan' }).safe).toBe(false);
    expect(checkDishSafety(eggDish, { diet: 'vegan' }).safe).toBe(false);
    expect(checkDishSafety(chicken, { diet: 'vegan' }).safe).toBe(false);
    expect(checkDishSafety(chana, { diet: 'vegan' }).safe).toBe(true);

    // Merging vegan with jain must stay monotonic: jain diet + dairy & egg blocked
    const merged = mergeConstraints({ diet: 'vegan', allergens: ['peanut'] }, {}, { diet: 'jain' });
    expect(merged.diet).toBe('jain');
    expect(merged.allergens).toContain('dairy');
    expect(merged.allergens).toContain('egg');
    expect(merged.allergens).toContain('peanut');
  });

  it('supports signup with All cuisines + None and preserves allergen enforcement independently', async () => {
    const agent = request.agent(ctx.instance.app);
    const signup = await agent.post('/api/auth/signup').send({
      email: 'all.none@example.com',
      password: 'Password!123',
      name: 'All Cuisines User',
      city: 'Mumbai',
      diet: 'all',
      allergens: []
    });
    expect(signup.status).toBe(201);
    expect(signup.body.user.diet).toBe('nonveg');
    expect(signup.body.user.allergens).toEqual([]);
    expect(typeof signup.body.csrf_token).toBe('string');

    const csrf = signup.body.csrf_token as string;
    // Now update profile to add peanut allergy while keeping All cuisines
    const patched = await agent
      .patch('/api/profile')
      .set('X-CSRF-Token', csrf)
      .send({ diet: 'all', allergens: ['peanut'] });
    expect(patched.status).toBe(200);
    expect(patched.body.user.diet).toBe('nonveg');
    expect(patched.body.user.allergens).toEqual(['peanut']);

    // Search must still allow nonveg dishes without peanuts, and block peanut dishes
    const meatNoPeanut = { name: 'Chicken Tikka', vegType: 'nonveg' as const, jainFriendly: false, allergens: [] };
    const peanutDish = { name: 'Peanut Chikki', vegType: 'veg' as const, jainFriendly: true, allergens: ['peanut'] };
    expect(checkDishSafety(meatNoPeanut, { diet: patched.body.user.diet, allergens: patched.body.user.allergens }).safe).toBe(true);
    expect(checkDishSafety(peanutDish, { diet: patched.body.user.diet, allergens: patched.body.user.allergens }).safe).toBe(false);
  });

  it('supports vegan signup, profile switching, and preserves existing preferences on partial patch', async () => {
    const agent = request.agent(ctx.instance.app);
    const signup = await agent.post('/api/auth/signup').send({
      email: 'vegan.user@example.com',
      password: 'Password!123',
      name: 'Vegan User',
      city: 'Bengaluru',
      diet: 'vegan',
      allergens: ['soy']
    });
    expect(signup.status).toBe(201);
    expect(signup.body.user.diet).toBe('vegan');
    expect(signup.body.user.allergens).toEqual(['soy']);

    const csrf = signup.body.csrf_token as string;
    // Partial patch updating city must NOT wipe diet or allergens
    const patchCity = await agent
      .patch('/api/profile')
      .set('X-CSRF-Token', csrf)
      .send({ city: 'Pune' });
    expect(patchCity.status).toBe(200);
    expect(patchCity.body.user.diet).toBe('vegan');
    expect(patchCity.body.user.allergens).toEqual(['soy']);
    expect(patchCity.body.user.city).toBe('Pune');

    // Menu for a vegan user must filter out dairy dishes (e.g. Paneer) even though dairy is not in user.allergens
    const menuRes = await agent.get('/api/restaurants/R003/menu');
    expect(menuRes.status).toBe(200);
    const dishes = menuRes.body.dishes as Array<{ name: string; allergens: string[] }>;
    for (const d of dishes) {
      expect(d.allergens).not.toContain('dairy');
      expect(d.allergens).not.toContain('egg');
      expect(d.allergens).not.toContain('soy');
    }
  });

  it('enforces CSRF on cart/chat/orders, recovers via /api/auth/me, and clears cookie properly on logout', async () => {
    const agent = request.agent(ctx.instance.app);
    const signup = await agent.post('/api/auth/signup').send({
      email: 'csrf.test@example.com',
      password: 'Password!123',
      name: 'CSRF Tester',
      city: 'Mumbai',
      diet: 'veg',
      allergens: []
    });
    expect(signup.status).toBe(201);

    // 1. Missing CSRF on protected POST -> 403
    const noCsrfCart = await agent.post('/api/cart/items').send({ dish_id: 'D0053', quantity: 1 });
    expect(noCsrfCart.status).toBe(403);
    expect(noCsrfCart.body.error.code).toBe('FORBIDDEN');
    expect(noCsrfCart.body.error.message).toMatch(/csrf/i);

    // 2. Stale/wrong CSRF on chat -> 403
    const staleCsrfChat = await agent
      .post('/api/chat')
      .set('X-CSRF-Token', 'csrf_stale_wrong_value')
      .send({ message: 'preview my order' });
    expect(staleCsrfChat.status).toBe(403);
    expect(staleCsrfChat.body.error.message).toMatch(/csrf/i);

    // 3. Refresh CSRF from /api/auth/me (session restoration) -> works!
    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    const freshCsrf = me.body.csrf_token as string;
    expect(freshCsrf).toBeTruthy();

    // Get a real veg dish in Mumbai
    const rests = await agent.get('/api/restaurants?city=Mumbai&limit=1');
    expect(rests.status).toBe(200);
    const firstRestId = rests.body.restaurants[0].id as string;
    const menu = await agent.get(`/api/restaurants/${firstRestId}/menu`);
    expect(menu.status).toBe(200);
    const firstDishId = menu.body.dishes[0].id as string;

    // 4. Add to cart with fresh CSRF -> 200
    const addOk = await agent
      .post('/api/cart/items')
      .set('X-CSRF-Token', freshCsrf)
      .send({ dish_id: firstDishId, quantity: 1 });
    expect(addOk.status).toBe(200);

    // 5. Logout returns matching Set-Cookie clearing header and invalidates session
    const logout = await agent.post('/api/auth/logout').set('X-CSRF-Token', freshCsrf);
    expect(logout.status).toBe(200);
    const setCookies = logout.headers['set-cookie'] as string[] | undefined;
    expect(setCookies?.some((c) => c.startsWith('twiggy_session=;') && /HttpOnly/i.test(c) && /Path=\//i.test(c))).toBe(true);

    const meAfterLogout = await agent.get('/api/auth/me');
    expect(meAfterLogout.status).toBe(401);
  });

  it('preserves distinct dataset dish variants in R003 (Chilli Paneer) with intact IDs, prices, and allergens', async () => {
    const agent = request.agent(ctx.instance.app);
    await agent.post('/api/auth/signup').send({
      email: 'variant.check@example.com',
      password: 'Password!123',
      name: 'Variant Checker',
      city: 'Bengaluru',
      diet: 'veg',
      allergens: []
    });

    const menu = await agent.get('/api/restaurants/R003/menu');
    expect(menu.status).toBe(200);
    const chilliPaneer = (menu.body.dishes as Array<{ id: string; name: string; price_inr: number; prep_minutes: number; allergens: string[] }>)
      .filter((d) => /chilli paneer/i.test(d.name));
    expect(chilliPaneer.length).toBeGreaterThanOrEqual(2);
    const ids = new Set(chilliPaneer.map((d) => d.id));
    expect(ids.size).toBe(chilliPaneer.length);
    for (const d of chilliPaneer) {
      expect(d.allergens).toContain('dairy');
      expect(d.price_inr).toBeGreaterThan(0);
    }
  });
});
