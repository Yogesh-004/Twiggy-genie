import { and, eq, asc, inArray } from 'drizzle-orm';
import type { AppDb } from '../db/index.js';
import {
  carts,
  cartItems,
  dishes,
  restaurants,
  type EffectiveConstraints,
  type OrderItemSnapshot
} from '../db/schema.js';
import { getConfig } from '../config.js';
import { systemClock, type Clock } from '../clock.js';
import { genId, computeCartHash } from '../auth/crypto.js';
import { DomainError } from './errors.js';
import { checkDishSafety, isRestaurantOpenNow, mergeConstraints } from './policy.js';
import { computeCityCentroid, computeEtaMinutes } from './eta.js';
import type { PublicUser } from '../auth/service.js';
import { stripControlDirectives } from '../db/sanitize.js';

export interface CartTotals {
  subtotalPaise: number;
  deliveryFeePaise: number;
  platformFeePaise: number;
  taxPaise: number;
  totalPaise: number;
}

export function calculateTotals(subtotalPaise: number): CartTotals {
  const config = getConfig();
  if (subtotalPaise <= 0) {
    return { subtotalPaise: 0, deliveryFeePaise: 0, platformFeePaise: 0, taxPaise: 0, totalPaise: 0 };
  }
  const deliveryFeePaise = config.DELIVERY_FEE_PAISE;
  const platformFeePaise = config.PLATFORM_FEE_PAISE;
  const taxPaise = Math.round((subtotalPaise * config.TAX_BPS) / 10000);
  return {
    subtotalPaise,
    deliveryFeePaise,
    platformFeePaise,
    taxPaise,
    totalPaise: subtotalPaise + deliveryFeePaise + platformFeePaise + taxPaise
  };
}

export interface CartView {
  cart_id: string | null;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    open_hours: string;
    is_open: boolean;
  } | null;
  items: Array<{
    dish_id: string;
    name: string;
    veg_type: string;
    jain_friendly: boolean;
    allergens: string[];
    quantity: number;
    unit_price_paise: number;
    unit_price_inr: number;
    line_total_paise: number;
    line_total_inr: number;
    prep_minutes: number;
  }>;
  subtotal_paise: number;
  delivery_fee_paise: number;
  platform_fee_paise: number;
  tax_paise: number;
  total_paise: number;
  total_inr: number;
  eta_minutes: number;
  effective_constraints: EffectiveConstraints;
  cart_hash: string | null;
  item_count: number;
}

export class CartService {
  constructor(
    private readonly db: AppDb,
    private readonly clock: Clock = systemClock
  ) {}

  private async resolveUserLocation(user: PublicUser, restaurantCity: string) {
    if (user.addressLat !== null && user.addressLng !== null) {
      return { lat: user.addressLat, lng: user.addressLng };
    }
    const cityRests = await this.db
      .select({ lat: restaurants.lat, lng: restaurants.lng })
      .from(restaurants)
      .where(eq(restaurants.city, restaurantCity));
    return computeCityCentroid(cityRests);
  }

  async getCartView(user: PublicUser, enforceHours = false): Promise<CartView> {
    const [cart] = await this.db.select().from(carts).where(eq(carts.userId, user.id)).limit(1);
    if (!cart || !cart.restaurantId) {
      return {
        cart_id: cart?.id ?? null,
        restaurant: null,
        items: [],
        subtotal_paise: 0,
        delivery_fee_paise: 0,
        platform_fee_paise: 0,
        tax_paise: 0,
        total_paise: 0,
        total_inr: 0,
        eta_minutes: 0,
        effective_constraints: mergeConstraints(user, cart?.effectiveConstraints ?? {}),
        cart_hash: null,
        item_count: 0
      };
    }

    const [rest] = await this.db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, cart.restaurantId))
      .limit(1);

    const rows = await this.db
      .select({
        cartItem: cartItems,
        dish: dishes
      })
      .from(cartItems)
      .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
      .where(eq(cartItems.cartId, cart.id))
      .orderBy(asc(cartItems.dishId));

    if (!rest || rows.length === 0) {
      return {
        cart_id: cart.id,
        restaurant: null,
        items: [],
        subtotal_paise: 0,
        delivery_fee_paise: 0,
        platform_fee_paise: 0,
        tax_paise: 0,
        total_paise: 0,
        total_inr: 0,
        eta_minutes: 0,
        effective_constraints: mergeConstraints(user, cart.effectiveConstraints ?? {}),
        cart_hash: null,
        item_count: 0
      };
    }

    const openCheck = isRestaurantOpenNow(rest, this.clock, enforceHours);
    const items = rows.map(({ cartItem, dish }) => ({
      dish_id: dish.id,
      name: stripControlDirectives(dish.name),
      veg_type: dish.vegType,
      jain_friendly: dish.jainFriendly,
      allergens: dish.allergens,
      quantity: cartItem.quantity,
      unit_price_paise: dish.pricePaise,
      unit_price_inr: Math.round(dish.pricePaise / 100),
      line_total_paise: dish.pricePaise * cartItem.quantity,
      line_total_inr: Math.round((dish.pricePaise * cartItem.quantity) / 100),
      prep_minutes: dish.prepMinutes
    }));

    const subtotalPaise = items.reduce((s, i) => s + i.line_total_paise, 0);
    const totals = calculateTotals(subtotalPaise);
    const maxPrep = Math.max(...items.map((i) => i.prep_minutes));
    const dest = await this.resolveUserLocation(user, rest.city);
    const eta = dest
      ? computeEtaMinutes({ prepMinutes: maxPrep, restaurant: { lat: rest.lat, lng: rest.lng }, destination: dest })
          .etaMinutes
      : maxPrep + 10;

    const cartHash = computeCartHash({
      userId: user.id,
      restaurantId: rest.id,
      items: items.map((i) => ({
        dishId: i.dish_id,
        quantity: i.quantity,
        unitPricePaise: i.unit_price_paise
      })),
      address: user.address || user.city,
      totalPaise: totals.totalPaise
    });

    return {
      cart_id: cart.id,
      restaurant: {
        id: rest.id,
        name: stripControlDirectives(rest.name),
        city: rest.city,
        cuisine: rest.cuisine,
        open_hours: rest.openHours,
        is_open: openCheck.open
      },
      items,
      subtotal_paise: totals.subtotalPaise,
      delivery_fee_paise: totals.deliveryFeePaise,
      platform_fee_paise: totals.platformFeePaise,
      tax_paise: totals.taxPaise,
      total_paise: totals.totalPaise,
      total_inr: Math.round(totals.totalPaise / 100),
      eta_minutes: eta,
      effective_constraints: mergeConstraints(user, cart.effectiveConstraints ?? {}),
      cart_hash: cartHash,
      item_count: items.reduce((s, i) => s + i.quantity, 0)
    };
  }

  /**
   * Absolute-quantity cart mutation for idempotency.
   * Setting quantity = 0 removes the dish from the cart.
   */
  async addToCart(
    user: PublicUser,
    input: {
      dishId: string;
      quantity: number;
      replaceCart?: boolean;
      extraConstraints?: EffectiveConstraints;
      ignoreBudgetCheck?: boolean;
      enforceHours?: boolean;
    }
  ): Promise<CartView> {
    if (!Number.isInteger(input.quantity) || input.quantity < 0 || input.quantity > 50) {
      throw new DomainError('VALIDATION_ERROR', 'Quantity must be an integer between 0 and 50.');
    }

    const [dish] = await this.db.select().from(dishes).where(eq(dishes.id, input.dishId)).limit(1);
    if (!dish) {
      throw new DomainError('NOT_FOUND', `Dish "${input.dishId}" was not found.`, {
        nextStep: 'Use get_menu to pick a valid dish_id.'
      });
    }

    const [rest] = await this.db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, dish.restaurantId))
      .limit(1);
    if (!rest) {
      throw new DomainError('NOT_FOUND', `Restaurant for dish "${input.dishId}" was not found.`);
    }

    const now = this.clock.now();
    // Pre-resolve destination outside the transaction to avoid nested pool/PGlite lock waits.
    const preResolvedDest = await this.resolveUserLocation(user, rest.city);

    await this.db.transaction(async (tx) => {
      let [cart] = await tx.select().from(carts).where(eq(carts.userId, user.id)).limit(1);
      if (!cart) {
        const [inserted] = await tx
          .insert(carts)
          .values({
            id: genId('cart'),
            userId: user.id,
            restaurantId: null,
            effectiveConstraints: mergeConstraints(user, {}, input.extraConstraints),
            updatedAt: now
          })
          .returning();
        cart = inserted!;
      }

      const nextConstraints = mergeConstraints(
        user,
        cart.effectiveConstraints ?? {},
        input.extraConstraints
      );

      // Removing a dish (quantity === 0)
      if (input.quantity === 0) {
        await tx
          .delete(cartItems)
          .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dish.id)));
        const remaining = await tx.select().from(cartItems).where(eq(cartItems.cartId, cart.id));
        await tx
          .update(carts)
          .set({
            restaurantId: remaining.length === 0 ? null : cart.restaurantId,
            effectiveConstraints: nextConstraints,
            updatedAt: now
          })
          .where(eq(carts.id, cart.id));
        return;
      }

      // Check restaurant open status
      const openCheck = isRestaurantOpenNow(rest, this.clock, input.enforceHours ?? false);
      if (!openCheck.open) {
        throw new DomainError('RESTAURANT_CLOSED', openCheck.reason ?? 'Restaurant is closed.', {
          nextStep: 'Choose an open restaurant using search_restaurants.'
        });
      }

      // Enforce dietary & allergen safety deterministically (never weakened)
      const safety = checkDishSafety(dish, {
        diet: nextConstraints.diet,
        allergens: nextConstraints.allergens ?? []
      });
      if (!safety.safe) {
        throw new DomainError(safety.code ?? 'ALLERGEN_VIOLATION', safety.reasons.join(' '), {
          nextStep: 'Pick a compatible dish from get_menu or search_restaurants.',
          details: { dish_id: dish.id, effective_allergens: safety.effectiveAllergens }
        });
      }

      // One restaurant per active cart unless replaceCart is explicitly true
      const existingItems = await tx.select().from(cartItems).where(eq(cartItems.cartId, cart.id));
      const switchingRestaurant =
        cart.restaurantId !== null && cart.restaurantId !== rest.id && existingItems.length > 0;

      if (switchingRestaurant && !input.replaceCart) {
        throw new DomainError(
          'DIFFERENT_RESTAURANT_IN_CART',
          `Your cart already has items from restaurant ${cart.restaurantId}. Cannot mix items from ${rest.id}.`,
          {
            nextStep: 'Ask the user to confirm replacing their cart, then retry with replace_cart: true.',
            details: { current_restaurant_id: cart.restaurantId, new_restaurant_id: rest.id }
          }
        );
      }

      if (switchingRestaurant && input.replaceCart) {
        await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
      }

      // Check total payable budget BEFORE committing mutation
      const projectedItems = (switchingRestaurant ? [] : existingItems).filter((i) => i.dishId !== dish.id);
      const projectedSubtotal =
        projectedItems.reduce((sum, i) => sum + i.unitPricePaise * i.quantity, 0) +
        dish.pricePaise * input.quantity;
      const projectedTotals = calculateTotals(projectedSubtotal);

      if (
        !input.ignoreBudgetCheck &&
        nextConstraints.maxTotalPaise !== undefined &&
        projectedTotals.totalPaise > nextConstraints.maxTotalPaise
      ) {
        throw new DomainError(
          'BUDGET_EXCEEDED',
          `Cart total ₹${Math.round(projectedTotals.totalPaise / 100)} exceeds budget limit ₹${Math.round(nextConstraints.maxTotalPaise / 100)}.`,
          {
            nextStep: 'Choose a lower-priced item, reduce quantity, or confirm increasing the budget.',
            details: {
              projected_total_paise: projectedTotals.totalPaise,
              budget_paise: nextConstraints.maxTotalPaise
            }
          }
        );
      }

      // Check ETA constraint against the resulting cart's MAXIMUM prep time (not just the new dish).
      if (nextConstraints.maxEtaMinutes !== undefined) {
        let maxPrep = dish.prepMinutes;
        if (projectedItems.length > 0) {
          const otherIds = projectedItems.map((i) => i.dishId);
          const otherDishes = await tx
            .select({ prepMinutes: dishes.prepMinutes })
            .from(dishes)
            .where(inArray(dishes.id, otherIds));
          for (const od of otherDishes) {
            if (od.prepMinutes > maxPrep) maxPrep = od.prepMinutes;
          }
        }
        const eta = preResolvedDest
          ? computeEtaMinutes({
              prepMinutes: maxPrep,
              restaurant: { lat: rest.lat, lng: rest.lng },
              destination: preResolvedDest
            }).etaMinutes
          : maxPrep + 10;
        if (eta > nextConstraints.maxEtaMinutes) {
          throw new DomainError(
            'ETA_EXCEEDED',
            `Estimated delivery time (${eta} min) exceeds your ${nextConstraints.maxEtaMinutes} min limit.`,
            {
              nextStep: 'Search for a faster restaurant closer to your address.',
              details: { eta_minutes: eta, max_eta_minutes: nextConstraints.maxEtaMinutes }
            }
          );
        }
      }

      // Upsert with absolute quantity (idempotent)
      await tx
        .insert(cartItems)
        .values({
          id: genId('ci'),
          cartId: cart.id,
          dishId: dish.id,
          quantity: input.quantity,
          unitPricePaise: dish.pricePaise,
          createdAt: now,
          updatedAt: now
        })
        .onConflictDoUpdate({
          target: [cartItems.cartId, cartItems.dishId],
          set: {
            quantity: input.quantity,
            unitPricePaise: dish.pricePaise,
            updatedAt: now
          }
        });

      await tx
        .update(carts)
        .set({
          restaurantId: rest.id,
          effectiveConstraints: nextConstraints,
          updatedAt: now
        })
        .where(eq(carts.id, cart.id));
    });

    return this.getCartView(user, input.enforceHours ?? false);
  }

  async clearCart(user: PublicUser, enforceHours = false): Promise<CartView> {
    const [cart] = await this.db.select().from(carts).where(eq(carts.userId, user.id)).limit(1);
    if (cart) {
      await this.db.delete(cartItems).where(eq(cartItems.cartId, cart.id));
      await this.db
        .update(carts)
        .set({
          restaurantId: null,
          effectiveConstraints: mergeConstraints(user, {}),
          updatedAt: this.clock.now()
        })
        .where(eq(carts.id, cart.id));
    }
    return this.getCartView(user, enforceHours);
  }

  async snapshotItems(cartId: string): Promise<OrderItemSnapshot[]> {
    const rows = await this.db
      .select({ cartItem: cartItems, dish: dishes })
      .from(cartItems)
      .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
      .where(eq(cartItems.cartId, cartId))
      .orderBy(asc(cartItems.dishId));

    return rows.map(({ cartItem, dish }) => ({
      dishId: dish.id,
      name: stripControlDirectives(dish.name),
      vegType: dish.vegType,
      jainFriendly: dish.jainFriendly,
      allergens: dish.allergens,
      quantity: cartItem.quantity,
      unitPricePaise: dish.pricePaise,
      lineTotalPaise: dish.pricePaise * cartItem.quantity,
      prepMinutes: dish.prepMinutes
    }));
  }
}
