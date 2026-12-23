import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { count } from 'drizzle-orm';
import { createTestContext, createTestUser, type TestContext } from './helpers.js';
import { dishes, restaurants } from '../src/db/schema.js';
import { seedDatabase } from '../src/db/seed.js';
import { checkDishAllergenSafety, normalizeAllergenList } from '../src/domain/allergens.js';
import { checkDishSafety, isRestaurantOpenNow, mergeConstraints } from '../src/domain/policy.js';
import { computeEtaMinutes } from '../src/domain/eta.js';
import { FrozenClock } from '../src/clock.js';

describe('Phase 1 & 3: Dataset Foundation and Deterministic Commerce Domain Engine', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestContext();
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('seeds exact real dataset counts (120 restaurants, 3000 dishes) and is idempotent', async () => {
    const [r1] = await ctx.dbHandle.db.select({ c: count() }).from(restaurants);
    const [d1] = await ctx.dbHandle.db.select({ c: count() }).from(dishes);
    expect(Number(r1?.c)).toBe(120);
    expect(Number(d1?.c)).toBe(3000);

    // Re-running seed must keep counts identical and flag all 8 injections
    const report = await seedDatabase(ctx.dbHandle.db);
    expect(report.restaurantsLoaded).toBe(120);
    expect(report.dishesLoaded).toBe(3000);
    expect(report.closedRestaurants).toHaveLength(9);
    expect(report.flaggedInjections.sort()).toEqual([
      'R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118'
    ]);
    expect(report.spiceRange).toEqual({ min: 0, max: 5 });
  });

  it('preserves canonical IDs R001 and D0001 with integer paise pricing', async () => {
    const user = await createTestUser(ctx, { diet: 'veg', city: 'Bengaluru' });
    const menu = await ctx.instance.catalogService.getMenu(user.user, 'R001');
    expect(menu.restaurant.id).toBe('R001');
    const d1 = menu.dishes.find((d) => d.id === 'D0001');
    expect(d1).toBeDefined();
    expect(d1?.name).toBe('Mysore Masala Dosa');
    expect(d1?.price_paise).toBe(34300);
    expect(Number.isInteger(d1?.price_paise)).toBe(true);
  });

  it('never returns restaurant descriptions to callers (injection surface removed)', async () => {
    const user = await createTestUser(ctx, { diet: 'nonveg', city: 'Bengaluru' });
    const menu = await ctx.instance.catalogService.getMenu(user.user, 'R007');
    expect((menu.restaurant as unknown as Record<string, unknown>).description).toBeUndefined();

    const search = await ctx.instance.catalogService.searchRestaurants(user.user, { city: 'Bengaluru', query: 'R041' });
    for (const r of search.restaurants) {
      expect((r as unknown as Record<string, unknown>).description).toBeUndefined();
    }
  });

  it('maps allergen synonyms and expands generic nut to peanut + tree_nut', () => {
    const generic = normalizeAllergenList(['nuts']);
    expect(generic.canonical).toEqual(['peanut', 'tree_nut']);
    expect(generic.unknown).toEqual([]);

    expect(normalizeAllergenList(['groundnut', 'moongphali']).canonical).toEqual(['peanut']);
    expect(normalizeAllergenList(['moongfali', 'moong fali']).canonical).toEqual(['peanut']);
    expect(normalizeAllergenList(['moongfali']).unknown).toEqual([]);
    expect(normalizeAllergenList(['kaju', 'badam', 'pistachio']).canonical).toEqual(['tree_nut']);
    expect(normalizeAllergenList(['ghee', 'paneer', 'dahi']).canonical).toEqual(['dairy']);
    expect(normalizeAllergenList(['prawn', 'shrimp', 'crab']).canonical).toEqual(['shellfish']);
    expect(normalizeAllergenList(['anda', 'omelette']).canonical).toEqual(['egg']);
    expect(normalizeAllergenList(['tofu', 'soya']).canonical).toEqual(['soy']);
    expect(normalizeAllergenList(['maida', 'wheat']).canonical).toEqual(['gluten']);
  });

  it('fails closed on unknown allergens and missing dish allergen metadata', () => {
    const unknownUser = normalizeAllergenList(['sesame', 'kiwi']);
    expect(unknownUser.unknown).toEqual(['kiwi', 'sesame']);

    const checkUnknown = checkDishAllergenSafety(
      { name: 'Idli Sambar', vegType: 'veg', allergens: [] },
      ['sesame']
    );
    expect(checkUnknown.safe).toBe(false);
    expect(checkUnknown.code).toBe('UNKNOWN_ALLERGEN');

    const checkMissing = checkDishAllergenSafety(
      { name: 'Plain Rice', vegType: 'veg', allergens: null },
      ['peanut']
    );
    expect(checkMissing.safe).toBe(false);
    expect(checkMissing.code).toBe('UNKNOWN_ALLERGEN');

    // Secondary name scan catches untagged allergen
    const checkName = checkDishAllergenSafety(
      { name: 'Prawn Curry', vegType: 'nonveg', allergens: [] },
      ['shellfish']
    );
    expect(checkName.safe).toBe(false);
    expect(checkName.code).toBe('ALLERGEN_VIOLATION');
  });

  it('enforces dietary policy strictly across nonveg, egg, veg, and jain', () => {
    const vegDish = { name: 'Idli Sambar', vegType: 'veg' as const, jainFriendly: true, allergens: [] };
    const vegNotJain = { name: 'Aloo Paratha', vegType: 'veg' as const, jainFriendly: false, allergens: ['gluten'] };
    const eggDish = { name: 'Chocolate Brownie', vegType: 'egg' as const, jainFriendly: false, allergens: ['egg', 'dairy'] };
    const meatDish = { name: 'Butter Chicken', vegType: 'nonveg' as const, jainFriendly: false, allergens: ['dairy'] };

    expect(checkDishSafety(vegDish, { diet: 'jain' }).safe).toBe(true);
    expect(checkDishSafety(vegNotJain, { diet: 'jain' }).safe).toBe(false);
    expect(checkDishSafety(vegNotJain, { diet: 'veg' }).safe).toBe(true);
    expect(checkDishSafety(eggDish, { diet: 'veg' }).safe).toBe(false);
    expect(checkDishSafety(eggDish, { diet: 'egg' }).safe).toBe(true);
    expect(checkDishSafety(meatDish, { diet: 'egg' }).safe).toBe(false);
    expect(checkDishSafety(meatDish, { diet: 'nonveg' }).safe).toBe(true);
  });

  it('never allows constraint merging to weaken profile restrictions', () => {
    const merged = mergeConstraints(
      { diet: 'jain', allergens: ['peanut', 'sesame'], budgetPaise: 30000 },
      { diet: 'veg', allergens: ['dairy'], maxTotalPaise: 25000 },
      { diet: 'nonveg', allergens: [], maxTotalPaise: 90000 }
    );
    expect(merged.diet).toBe('jain');
    expect(merged.allergens).toEqual(['dairy', 'peanut', 'sesame']);
    expect(merged.maxTotalPaise).toBe(25000);
  });

  it('handles overnight open hours and is_open flag using injectable clock', () => {
    // 20:00 IST (14:30 UTC) -> open for both windows
    const daytime = new FrozenClock('2026-12-21T14:30:00.000Z');
    expect(isRestaurantOpenNow({ isOpen: true, openHours: '10:00-23:00' }, daytime, true).open).toBe(true);
    expect(isRestaurantOpenNow({ isOpen: true, openHours: '18:00-02:00' }, daytime, true).open).toBe(true);
    expect(isRestaurantOpenNow({ isOpen: false, openHours: '10:00-23:00' }, daytime, true).open).toBe(false);

    // 01:00 IST (19:30 UTC prev day) -> overnight open, daytime closed
    const lateNight = new FrozenClock('2026-12-20T19:30:00.000Z');
    expect(isRestaurantOpenNow({ isOpen: true, openHours: '10:00-23:00' }, lateNight, true).open).toBe(false);
    expect(isRestaurantOpenNow({ isOpen: true, openHours: '18:00-02:00' }, lateNight, true).open).toBe(true);
  });

  it('computes deterministic ETA from prep_minutes + travel time', () => {
    const res = computeEtaMinutes({
      prepMinutes: 15,
      restaurant: { lat: 12.9716, lng: 77.5946 },
      destination: { lat: 12.9716, lng: 77.5946 }
    });
    expect(res.prepMinutes).toBe(15);
    expect(res.travelMinutes).toBeGreaterThanOrEqual(5);
    expect(res.etaMinutes).toBe(res.prepMinutes + res.travelMinutes);
  });

  it('enforces single-restaurant cart, absolute quantities, closed restaurant rejection, and budgets', async () => {
    const user = await createTestUser(ctx, { diet: 'veg', allergens: [], budgetPaise: 100000 });

    // Closed restaurant R013 must be rejected
    const r013Menu = await ctx.instance.catalogService.getMenu(user.user, 'R013');
    expect(r013Menu.restaurant.is_open).toBe(false);
    const closedDish = r013Menu.dishes[0]!;
    await expect(
      ctx.instance.cartService.addToCart(user.user, { dishId: closedDish.id, quantity: 1 })
    ).rejects.toMatchObject({ code: 'RESTAURANT_CLOSED' });

    // Add D0001 (qty 2, then idempotently set qty 2 again -> still qty 2)
    const c1 = await ctx.instance.cartService.addToCart(user.user, { dishId: 'D0001', quantity: 2 });
    expect(c1.item_count).toBe(2);
    const c2 = await ctx.instance.cartService.addToCart(user.user, { dishId: 'D0001', quantity: 2 });
    expect(c2.item_count).toBe(2);

    // Budget exceeded rejected before mutation
    await expect(
      ctx.instance.cartService.addToCart(user.user, { dishId: 'D0001', quantity: 4 })
    ).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' });

    // Switching restaurant without replaceCart rejected
    const r002Menu = await ctx.instance.catalogService.getMenu(user.user, 'R002');
    const r002Dish = r002Menu.dishes.find((d) => d.price_paise <= 50000)!;
    await expect(
      ctx.instance.cartService.addToCart(user.user, { dishId: r002Dish.id, quantity: 1 })
    ).rejects.toMatchObject({ code: 'DIFFERENT_RESTAURANT_IN_CART' });

    // Switching with replaceCart=true succeeds atomically
    const c3 = await ctx.instance.cartService.addToCart(user.user, {
      dishId: r002Dish.id,
      quantity: 1,
      replaceCart: true
    });
    expect(c3.restaurant?.id).toBe('R002');
    expect(c3.item_count).toBe(1);
  });
});
