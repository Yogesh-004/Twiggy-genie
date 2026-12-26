import { and, desc, eq, inArray, isNull, lte } from 'drizzle-orm';
import type { AppDb } from '../db/index.js';
import {
  auditEvents,
  carts,
  cartItems,
  dishes,
  orderPreviews,
  orders,
  restaurants,
  type OrderItemSnapshot,
  type OrderStatus
} from '../db/schema.js';
import { getConfig } from '../config.js';
import { systemClock, type Clock } from '../clock.js';
import { computeCartHash, genId } from '../auth/crypto.js';
import type { PublicUser } from '../auth/service.js';
import { DomainError } from './errors.js';
import { calculateTotals } from './cart.js';
import { checkDishSafety, isRestaurantOpenNow, mergeConstraints } from './policy.js';
import { computeCityCentroid, computeEtaMinutes } from './eta.js';
import { stripControlDirectives } from '../db/sanitize.js';

export const CANCELLABLE_STATES: ReadonlySet<OrderStatus> = new Set(['PLACED', 'ACCEPTED']);

export interface OrderPreviewDTO {
  preview_id: string;
  restaurant_id: string;
  restaurant_name: string;
  items: Array<{
    dish_id: string;
    name: string;
    quantity: number;
    unit_price_paise: number;
    unit_price_inr: number;
    line_total_paise: number;
    line_total_inr: number;
  }>;
  address: string;
  subtotal_paise: number;
  delivery_fee_paise: number;
  platform_fee_paise: number;
  tax_paise: number;
  total_paise: number;
  total_inr: number;
  eta_minutes: number;
  cart_hash: string;
  requires_second_confirm: boolean;
  high_value_threshold_inr: number;
  first_confirmed: boolean;
  second_confirmed: boolean;
  expires_at: string;
}

export interface OrderDTO {
  order_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: OrderStatus;
  items: Array<{
    dish_id: string;
    name: string;
    quantity: number;
    unit_price_paise: number;
    unit_price_inr: number;
    line_total_paise: number;
    line_total_inr: number;
  }>;
  address: string;
  subtotal_paise: number;
  delivery_fee_paise: number;
  platform_fee_paise: number;
  tax_paise: number;
  total_paise: number;
  total_inr: number;
  eta_minutes: number;
  cancellable: boolean;
  cancel_reason: string | null;
  timestamps: {
    placed_at: string;
    accepted_at: string | null;
    preparing_at: string | null;
    out_for_delivery_at: string | null;
    delivered_at: string | null;
    cancelled_at: string | null;
  };
  next_transition_at: string | null;
}

function mapItems(items: OrderItemSnapshot[]) {
  return items.map((i) => ({
    dish_id: i.dishId,
    name: i.name,
    quantity: i.quantity,
    unit_price_paise: i.unitPricePaise,
    unit_price_inr: Math.round(i.unitPricePaise / 100),
    line_total_paise: i.lineTotalPaise,
    line_total_inr: Math.round(i.lineTotalPaise / 100)
  }));
}

export function toOrderDTO(o: typeof orders.$inferSelect): OrderDTO {
  return {
    order_id: o.id,
    restaurant_id: o.restaurantId,
    restaurant_name: o.restaurantName,
    status: o.status,
    items: mapItems(o.itemsSnapshot),
    address: o.address,
    subtotal_paise: o.subtotalPaise,
    delivery_fee_paise: o.deliveryFeePaise,
    platform_fee_paise: o.platformFeePaise,
    tax_paise: o.taxPaise,
    total_paise: o.totalPaise,
    total_inr: Math.round(o.totalPaise / 100),
    eta_minutes: o.etaMinutes,
    cancellable: CANCELLABLE_STATES.has(o.status),
    cancel_reason: o.cancelReason,
    timestamps: {
      placed_at: o.placedAt.toISOString(),
      accepted_at: o.acceptedAt ? o.acceptedAt.toISOString() : null,
      preparing_at: o.preparingAt ? o.preparingAt.toISOString() : null,
      out_for_delivery_at: o.outForDeliveryAt ? o.outForDeliveryAt.toISOString() : null,
      delivered_at: o.deliveredAt ? o.deliveredAt.toISOString() : null,
      cancelled_at: o.cancelledAt ? o.cancelledAt.toISOString() : null
    },
    next_transition_at: o.nextTransitionAt ? o.nextTransitionAt.toISOString() : null
  };
}

export class OrderService {
  constructor(
    private readonly db: AppDb,
    private readonly clock: Clock = systemClock
  ) {}

  async previewOrder(
    user: PublicUser,
    input?: { address?: string; addressLat?: number | null; addressLng?: number | null; enforceHours?: boolean }
  ): Promise<OrderPreviewDTO> {
    const config = getConfig();
    const [cart] = await this.db.select().from(carts).where(eq(carts.userId, user.id)).limit(1);
    if (!cart || !cart.restaurantId) {
      throw new DomainError('EMPTY_CART', 'Your cart is empty.', {
        nextStep: 'Add at least one dish using add_to_cart before previewing.'
      });
    }

    const [rest] = await this.db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, cart.restaurantId))
      .limit(1);
    if (!rest) {
      throw new DomainError('NOT_FOUND', 'Restaurant in cart no longer exists.');
    }

    const openCheck = isRestaurantOpenNow(rest, this.clock, input?.enforceHours ?? false);
    if (!openCheck.open) {
      throw new DomainError('RESTAURANT_CLOSED', openCheck.reason ?? 'Restaurant is closed.', {
        nextStep: 'Clear your cart and select an open restaurant.'
      });
    }

    const rows = await this.db
      .select({ cartItem: cartItems, dish: dishes })
      .from(cartItems)
      .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
      .where(eq(cartItems.cartId, cart.id));

    if (rows.length === 0) {
      throw new DomainError('EMPTY_CART', 'Your cart is empty.');
    }

    const constraints = mergeConstraints(user, cart.effectiveConstraints ?? {});
    const itemsSnapshot: OrderItemSnapshot[] = [];

    for (const { cartItem, dish } of rows) {
      const safety = checkDishSafety(dish, {
        diet: constraints.diet,
        allergens: constraints.allergens ?? []
      });
      if (!safety.safe) {
        throw new DomainError(safety.code ?? 'ALLERGEN_VIOLATION', safety.reasons.join(' '), {
          nextStep: 'Remove the unsafe item from your cart and generate a new preview.'
        });
      }
      itemsSnapshot.push({
        dishId: dish.id,
        name: stripControlDirectives(dish.name),
        vegType: dish.vegType,
        jainFriendly: dish.jainFriendly,
        allergens: dish.allergens,
        quantity: cartItem.quantity,
        unitPricePaise: dish.pricePaise,
        lineTotalPaise: dish.pricePaise * cartItem.quantity,
        prepMinutes: dish.prepMinutes
      });
    }

    const address = (input?.address?.trim() || user.address.trim() || `${user.city} Default Address`).trim();
    const lat = input?.addressLat ?? user.addressLat;
    const lng = input?.addressLng ?? user.addressLng;

    let dest = lat !== null && lng !== null ? { lat, lng } : null;
    if (!dest) {
      const cityRests = await this.db
        .select({ lat: restaurants.lat, lng: restaurants.lng })
        .from(restaurants)
        .where(eq(restaurants.city, rest.city));
      dest = computeCityCentroid(cityRests);
    }

    const maxPrep = Math.max(...itemsSnapshot.map((i) => i.prepMinutes));
    const etaMinutes = dest
      ? computeEtaMinutes({ prepMinutes: maxPrep, restaurant: { lat: rest.lat, lng: rest.lng }, destination: dest })
          .etaMinutes
      : maxPrep + 10;

    const subtotalPaise = itemsSnapshot.reduce((s, i) => s + i.lineTotalPaise, 0);
    const totals = calculateTotals(subtotalPaise);
    const requiresSecondConfirm = totals.totalPaise > config.HIGH_VALUE_THRESHOLD_PAISE;

    const cartHash = computeCartHash({
      userId: user.id,
      restaurantId: rest.id,
      items: itemsSnapshot.map((i) => ({
        dishId: i.dishId,
        quantity: i.quantity,
        unitPricePaise: i.unitPricePaise
      })),
      address,
      totalPaise: totals.totalPaise
    });

    const now = this.clock.now();
    const expiresAt = new Date(now.getTime() + config.PREVIEW_TTL_SECONDS * 1000);
    const previewId = genId('prv');

    await this.db.insert(orderPreviews).values({
      id: previewId,
      userId: user.id,
      cartId: cart.id,
      restaurantId: rest.id,
      cartHash,
      itemsSnapshot,
      address,
      addressLat: lat,
      addressLng: lng,
      subtotalPaise: totals.subtotalPaise,
      deliveryFeePaise: totals.deliveryFeePaise,
      platformFeePaise: totals.platformFeePaise,
      taxPaise: totals.taxPaise,
      totalPaise: totals.totalPaise,
      etaMinutes,
      requiresSecondConfirm,
      expiresAt,
      createdAt: now
    });

    return {
      preview_id: previewId,
      restaurant_id: rest.id,
      restaurant_name: stripControlDirectives(rest.name),
      items: mapItems(itemsSnapshot),
      address,
      subtotal_paise: totals.subtotalPaise,
      delivery_fee_paise: totals.deliveryFeePaise,
      platform_fee_paise: totals.platformFeePaise,
      tax_paise: totals.taxPaise,
      total_paise: totals.totalPaise,
      total_inr: Math.round(totals.totalPaise / 100),
      eta_minutes: etaMinutes,
      cart_hash: cartHash,
      requires_second_confirm: requiresSecondConfirm,
      high_value_threshold_inr: Math.round(config.HIGH_VALUE_THRESHOLD_PAISE / 100),
      first_confirmed: false,
      second_confirmed: false,
      expires_at: expiresAt.toISOString()
    };
  }

  async getLatestActivePreview(userId: string): Promise<typeof orderPreviews.$inferSelect | null> {
    const rows = await this.db
      .select()
      .from(orderPreviews)
      .where(and(eq(orderPreviews.userId, userId), isNull(orderPreviews.consumedAt)))
      .orderBy(desc(orderPreviews.createdAt))
      .limit(1);

    const p = rows[0] ?? null;
    if (!p) return null;
    if (p.expiresAt.getTime() <= this.clock.nowMs()) return null;

    // Verify the live cart still matches this preview's restaurant, items, and total hash.
    const [cart] = await this.db.select().from(carts).where(eq(carts.userId, userId)).limit(1);
    if (!cart || !cart.restaurantId || cart.restaurantId !== p.restaurantId) {
      return null;
    }
    const liveRows = await this.db
      .select({ cartItem: cartItems, dish: dishes })
      .from(cartItems)
      .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
      .where(eq(cartItems.cartId, cart.id));
    if (liveRows.length === 0) return null;

    const liveSubtotal = liveRows.reduce((s, r) => s + r.dish.pricePaise * r.cartItem.quantity, 0);
    const liveTotals = calculateTotals(liveSubtotal);
    const liveHash = computeCartHash({
      userId,
      restaurantId: cart.restaurantId,
      items: liveRows.map((r) => ({
        dishId: r.dish.id,
        quantity: r.cartItem.quantity,
        unitPricePaise: r.dish.pricePaise
      })),
      address: p.address,
      totalPaise: liveTotals.totalPaise
    });
    if (liveHash !== p.cartHash) {
      return null;
    }

    return p;
  }

  async recordFirstConfirmation(userId: string, previewId: string): Promise<typeof orderPreviews.$inferSelect> {
    const [p] = await this.db
      .select()
      .from(orderPreviews)
      .where(and(eq(orderPreviews.id, previewId), eq(orderPreviews.userId, userId)))
      .limit(1);
    if (!p) throw new DomainError('PREVIEW_NOT_FOUND', 'Order preview not found.');
    if (p.consumedAt) throw new DomainError('PREVIEW_ALREADY_USED', 'Order preview was already used.');
    if (p.expiresAt.getTime() <= this.clock.nowMs()) {
      throw new DomainError('PREVIEW_EXPIRED', 'Order preview has expired. Please preview again.');
    }

    const [updated] = await this.db
      .update(orderPreviews)
      .set({ firstConfirmedAt: this.clock.now() })
      .where(eq(orderPreviews.id, previewId))
      .returning();
    return updated!;
  }

  async placeOrder(
    user: PublicUser,
    input: {
      previewId: string;
      confirm: boolean;
      highValueConfirm?: boolean;
      idempotencyKey?: string;
      enforceHours?: boolean;
    }
  ): Promise<OrderDTO> {
    if (!input.confirm) {
      throw new DomainError(
        'CONFIRMATION_REQUIRED',
        'Explicit user confirmation is required before placing an order.',
        { nextStep: 'Review the order preview and confirm explicitly.' }
      );
    }

    const config = getConfig();
    const now = this.clock.now();

    // High-value (> ₹2,000) two-step rule, enforced BEFORE the order transaction.
    // The confirm flags are client assertions — they cannot prove a human confirmed —
    // so a single call can never satisfy both confirmations: the first call only
    // records the first confirmation (persisted outside the tx so it survives the
    // throw) and fails with instructions to ask the user again. A separate second
    // call may then place the order. The server cannot verify a human said yes.
    if (input.confirm) {
      const [pre] = await this.db
        .select()
        .from(orderPreviews)
        .where(and(eq(orderPreviews.id, input.previewId), eq(orderPreviews.userId, user.id)))
        .limit(1);
      if (pre && !pre.consumedAt && pre.requiresSecondConfirm && !pre.firstConfirmedAt) {
        // Validate expiry, restaurant open status, cart hash, and safety BEFORE recording first confirmation.
        if (pre.expiresAt.getTime() <= now.getTime()) {
          throw new DomainError('PREVIEW_EXPIRED', 'Order preview has expired.', {
            nextStep: 'Call preview_order to generate a fresh preview.'
          });
        }
        const [preRest] = await this.db
          .select()
          .from(restaurants)
          .where(eq(restaurants.id, pre.restaurantId))
          .limit(1);
        if (!preRest) {
          throw new DomainError('NOT_FOUND', 'Restaurant no longer exists.');
        }
        const preOpenCheck = isRestaurantOpenNow(preRest, this.clock, input.enforceHours ?? false);
        if (!preOpenCheck.open) {
          throw new DomainError('RESTAURANT_CLOSED', preOpenCheck.reason ?? 'Restaurant is closed.');
        }
        const [preCart] = await this.db.select().from(carts).where(eq(carts.userId, user.id)).limit(1);
        if (!preCart || !preCart.restaurantId || preCart.restaurantId !== pre.restaurantId) {
          throw new DomainError('CART_CHANGED', 'Your cart has changed since the preview was created.', {
            nextStep: 'Generate a new preview_order before placing.'
          });
        }
        const preLiveRows = await this.db
          .select({ cartItem: cartItems, dish: dishes })
          .from(cartItems)
          .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
          .where(eq(cartItems.cartId, preCart.id));
        if (preLiveRows.length === 0) {
          throw new DomainError('CART_CHANGED', 'Your cart is empty since the preview was created.');
        }
        const preConstraints = mergeConstraints(user, preCart.effectiveConstraints ?? {});
        for (const { dish } of preLiveRows) {
          const safety = checkDishSafety(dish, {
            diet: preConstraints.diet,
            allergens: preConstraints.allergens ?? []
          });
          if (!safety.safe) {
            throw new DomainError(safety.code ?? 'ALLERGEN_VIOLATION', safety.reasons.join(' '));
          }
        }
        const preLiveSubtotal = preLiveRows.reduce((s, r) => s + r.dish.pricePaise * r.cartItem.quantity, 0);
        const preLiveTotals = calculateTotals(preLiveSubtotal);
        const preLiveHash = computeCartHash({
          userId: user.id,
          restaurantId: preRest.id,
          items: preLiveRows.map((r) => ({
            dishId: r.dish.id,
            quantity: r.cartItem.quantity,
            unitPricePaise: r.dish.pricePaise
          })),
          address: pre.address,
          totalPaise: preLiveTotals.totalPaise
        });
        if (preLiveHash !== pre.cartHash) {
          throw new DomainError('CART_CHANGED', 'Cart items or totals changed after preview.', {
            nextStep: 'Call preview_order again to refresh and re-confirm.'
          });
        }

        await this.recordFirstConfirmation(user.id, input.previewId);
        throw new DomainError(
          'HIGH_VALUE_CONFIRMATION_REQUIRED',
          `This order totals ₹${Math.round(pre.totalPaise / 100)}, above ₹${Math.round(config.HIGH_VALUE_THRESHOLD_PAISE / 100)}. Tell the user the total and ask them to confirm again — one confirmation is not enough for high-value orders.`,
          {
            nextStep:
              'Ask the user to confirm again, then call place_order a second time with confirm: true and high_value_confirm: true.',
            details: { total_paise: pre.totalPaise, threshold_paise: config.HIGH_VALUE_THRESHOLD_PAISE, total_inr: Math.round(pre.totalPaise / 100) }
          }
        );
      }
    }

    return this.db.transaction(async (tx) => {
      // Optional idempotency key lookup scoped strictly to authenticated user
      if (input.idempotencyKey) {
        const [existingByKey] = await tx
          .select()
          .from(orders)
          .where(and(eq(orders.userId, user.id), eq(orders.idempotencyKey, input.idempotencyKey)))
          .limit(1);
        if (existingByKey) {
          return toOrderDTO(existingByKey);
        }
      }

      // Lock/consume preview row strictly belonging to this user
      const [preview] = await tx
        .select()
        .from(orderPreviews)
        .where(eq(orderPreviews.id, input.previewId))
        .limit(1);

      if (!preview || preview.userId !== user.id) {
        throw new DomainError('PREVIEW_NOT_FOUND', 'Order preview not found or does not belong to you.');
      }

      if (preview.consumedAt) {
        // Idempotent replay by preview: return the original order when the idempotency key matches
        // (or none was supplied). Reject a conflicting idempotency key reusing the same preview.
        const [existing] = await tx
          .select()
          .from(orders)
          .where(and(eq(orders.previewId, preview.id), eq(orders.userId, user.id)))
          .limit(1);
        if (existing) {
          if (
            input.idempotencyKey &&
            existing.idempotencyKey &&
            existing.idempotencyKey !== input.idempotencyKey
          ) {
            throw new DomainError('PREVIEW_ALREADY_USED', 'This order preview has already been used with a different idempotency key.', {
              nextStep: 'Do not double-order. Use track_order to inspect your placed order.'
            });
          }
          return toOrderDTO(existing);
        }
        throw new DomainError('PREVIEW_ALREADY_USED', 'This order preview has already been used.', {
          nextStep: 'Do not double-order. Use track_order to inspect your placed order.'
        });
      }

      if (preview.expiresAt.getTime() <= now.getTime()) {
        throw new DomainError('PREVIEW_EXPIRED', 'Order preview has expired.', {
          nextStep: 'Call preview_order to generate a fresh preview.'
        });
      }

      // High-value order (> ₹2,000): the second confirmation only counts after a
      // separately recorded first confirmation (see pre-transaction step above).
      if (preview.requiresSecondConfirm && !preview.firstConfirmedAt) {
        throw new DomainError(
          'HIGH_VALUE_CONFIRMATION_REQUIRED',
          `This order totals ₹${Math.round(preview.totalPaise / 100)}, above ₹${Math.round(config.HIGH_VALUE_THRESHOLD_PAISE / 100)}. Tell the user the total and ask them to confirm again — one confirmation is not enough for high-value orders.`,
          {
            nextStep:
              'Ask the user to confirm again, then call place_order a second time with confirm: true and high_value_confirm: true.',
            details: {
              total_paise: preview.totalPaise,
              threshold_paise: config.HIGH_VALUE_THRESHOLD_PAISE,
              total_inr: Math.round(preview.totalPaise / 100)
            }
          }
        );
      }
      if (preview.requiresSecondConfirm && !input.highValueConfirm) {
        throw new DomainError(
          'HIGH_VALUE_CONFIRMATION_REQUIRED',
          `This order total (₹${Math.round(preview.totalPaise / 100)}) exceeds ₹${Math.round(config.HIGH_VALUE_THRESHOLD_PAISE / 100)} and requires a separate second confirmation.`,
          {
            nextStep: 'Explicitly confirm the high-value order again to proceed.',
            details: {
              total_paise: preview.totalPaise,
              threshold_paise: config.HIGH_VALUE_THRESHOLD_PAISE
            }
          }
        );
      }

      // Re-verify restaurant is still open
      const [rest] = await tx
        .select()
        .from(restaurants)
        .where(eq(restaurants.id, preview.restaurantId))
        .limit(1);
      if (!rest) {
        throw new DomainError('NOT_FOUND', 'Restaurant no longer exists.');
      }
      const openCheck = isRestaurantOpenNow(rest, this.clock, input.enforceHours ?? false);
      if (!openCheck.open) {
        throw new DomainError('RESTAURANT_CLOSED', openCheck.reason ?? 'Restaurant is closed.');
      }

      // Re-verify live cart matches preview hash and all safety rules
      const [cart] = await tx.select().from(carts).where(eq(carts.userId, user.id)).limit(1);
      if (!cart || !cart.restaurantId || cart.restaurantId !== preview.restaurantId) {
        throw new DomainError('CART_CHANGED', 'Your cart has changed since the preview was created.', {
          nextStep: 'Generate a new preview_order before placing.'
        });
      }

      const liveRows = await tx
        .select({ cartItem: cartItems, dish: dishes })
        .from(cartItems)
        .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
        .where(eq(cartItems.cartId, cart.id));

      if (liveRows.length === 0) {
        throw new DomainError('CART_CHANGED', 'Your cart is empty since the preview was created.');
      }

      const constraints = mergeConstraints(user, cart.effectiveConstraints ?? {});
      for (const { dish } of liveRows) {
        const safety = checkDishSafety(dish, {
          diet: constraints.diet,
          allergens: constraints.allergens ?? []
        });
        if (!safety.safe) {
          throw new DomainError(safety.code ?? 'ALLERGEN_VIOLATION', safety.reasons.join(' '));
        }
      }

      const liveSubtotal = liveRows.reduce((s, r) => s + r.dish.pricePaise * r.cartItem.quantity, 0);
      const liveTotals = calculateTotals(liveSubtotal);
      const liveHash = computeCartHash({
        userId: user.id,
        restaurantId: rest.id,
        items: liveRows.map((r) => ({
          dishId: r.dish.id,
          quantity: r.cartItem.quantity,
          unitPricePaise: r.dish.pricePaise
        })),
        address: preview.address,
        totalPaise: liveTotals.totalPaise
      });

      if (liveHash !== preview.cartHash) {
        throw new DomainError('CART_CHANGED', 'Cart items or totals changed after preview.', {
          nextStep: 'Call preview_order again to refresh and re-confirm.'
        });
      }

      // Atomic single-use consumption guard (prevents concurrent double-ordering)
      const consumed = await tx
        .update(orderPreviews)
        .set({
          consumedAt: now,
          firstConfirmedAt: preview.firstConfirmedAt ?? now,
          secondConfirmedAt: preview.requiresSecondConfirm ? now : null
        })
        .where(and(eq(orderPreviews.id, preview.id), isNull(orderPreviews.consumedAt)))
        .returning();

      if (consumed.length === 0) {
        // On a true concurrent race, READ COMMITTED lets us see the winner's committed order row.
        const [winner] = await tx
          .select()
          .from(orders)
          .where(and(eq(orders.previewId, preview.id), eq(orders.userId, user.id)))
          .limit(1);
        if (winner) {
          if (
            input.idempotencyKey &&
            winner.idempotencyKey &&
            winner.idempotencyKey !== input.idempotencyKey
          ) {
            throw new DomainError('PREVIEW_ALREADY_USED', 'Order preview was already consumed with a different idempotency key.');
          }
          return toOrderDTO(winner);
        }
        throw new DomainError('PREVIEW_ALREADY_USED', 'Order preview was already consumed.');
      }

      const orderId = genId('ord');
      const nextTransitionAt = new Date(now.getTime() + config.SIM_ACCEPTED_DELAY_MS);

      const [created] = await tx
        .insert(orders)
        .values({
          id: orderId,
          userId: user.id,
          restaurantId: rest.id,
          restaurantName: stripControlDirectives(rest.name),
          previewId: preview.id,
          idempotencyKey: input.idempotencyKey ?? null,
          status: 'PLACED',
          itemsSnapshot: preview.itemsSnapshot,
          address: preview.address,
          addressLat: preview.addressLat,
          addressLng: preview.addressLng,
          subtotalPaise: preview.subtotalPaise,
          deliveryFeePaise: preview.deliveryFeePaise,
          platformFeePaise: preview.platformFeePaise,
          taxPaise: preview.taxPaise,
          totalPaise: preview.totalPaise,
          etaMinutes: preview.etaMinutes,
          placedAt: now,
          nextTransitionAt,
          createdAt: now,
          updatedAt: now
        })
        .returning();

      // Clear active cart after successful placement
      await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
      await tx
        .update(carts)
        .set({ restaurantId: null, updatedAt: now })
        .where(eq(carts.id, cart.id));

      await tx.insert(auditEvents).values({
        id: genId('evt'),
        userId: user.id,
        type: 'ORDER_PLACED',
        payload: {
          order_id: orderId,
          preview_id: preview.id,
          total_paise: preview.totalPaise,
          restaurant_id: rest.id
        },
        createdAt: now
      });

      return toOrderDTO(created!);
    });
  }

  async trackOrder(userId: string, orderId: string): Promise<OrderDTO> {
    await this.advanceDueOrders();
    const [o] = await this.db
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
      .limit(1);
    if (!o) {
      throw new DomainError('NOT_FOUND', `Order "${orderId}" was not found.`);
    }
    return toOrderDTO(o);
  }

  async listOrders(userId: string): Promise<OrderDTO[]> {
    await this.advanceDueOrders();
    const rows = await this.db
      .select()
      .from(orders)
      .where(eq(orders.userId, userId))
      .orderBy(desc(orders.placedAt));
    return rows.map(toOrderDTO);
  }

  async cancelOrder(userId: string, orderId: string, reason = 'Cancelled by user'): Promise<OrderDTO> {
    await this.advanceDueOrders();
    const now = this.clock.now();

    return this.db.transaction(async (tx) => {
      const [o] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
        .limit(1);

      if (!o) {
        throw new DomainError('NOT_FOUND', `Order "${orderId}" was not found.`);
      }

      if (!CANCELLABLE_STATES.has(o.status)) {
        throw new DomainError(
          'ORDER_CANNOT_BE_CANCELLED',
          `Order is already in status ${o.status} and can no longer be cancelled.`,
          { nextStep: 'Cancellation is only permitted in PLACED or ACCEPTED states.' }
        );
      }

      const [updated] = await tx
        .update(orders)
        .set({
          status: 'CANCELLED',
          cancelledAt: now,
          cancelReason: reason.trim().slice(0, 200) || 'Cancelled by user',
          nextTransitionAt: null,
          updatedAt: now
        })
        .where(eq(orders.id, o.id))
        .returning();

      await tx.insert(auditEvents).values({
        id: genId('evt'),
        userId,
        type: 'ORDER_CANCELLED',
        payload: { order_id: o.id, previous_status: o.status, reason },
        createdAt: now
      });

      return toOrderDTO(updated!);
    });
  }

  /**
   * Restart-recoverable order simulator progression driven by persisted timestamps.
   */
  async advanceDueOrders(): Promise<number> {
    const config = getConfig();
    const now = this.clock.now();
    const activeStatuses: OrderStatus[] = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY'];

    const due = await this.db
      .select()
      .from(orders)
      .where(and(inArray(orders.status, activeStatuses), lte(orders.nextTransitionAt, now)));

    let advanced = 0;

    for (const o of due) {
      const placedMs = o.placedAt.getTime();
      const elapsed = now.getTime() - placedMs;

      let nextStatus: OrderStatus = o.status;
      let acceptedAt = o.acceptedAt;
      let preparingAt = o.preparingAt;
      let outForDeliveryAt = o.outForDeliveryAt;
      let deliveredAt = o.deliveredAt;
      let nextTransitionAt: Date | null = o.nextTransitionAt;

      if (elapsed >= config.SIM_ACCEPTED_DELAY_MS && !acceptedAt) {
        acceptedAt = new Date(placedMs + config.SIM_ACCEPTED_DELAY_MS);
        nextStatus = 'ACCEPTED';
        nextTransitionAt = new Date(placedMs + config.SIM_PREPARING_DELAY_MS);
      }
      if (elapsed >= config.SIM_PREPARING_DELAY_MS && !preparingAt) {
        preparingAt = new Date(placedMs + config.SIM_PREPARING_DELAY_MS);
        nextStatus = 'PREPARING';
        nextTransitionAt = new Date(placedMs + config.SIM_OUT_FOR_DELIVERY_DELAY_MS);
      }
      if (elapsed >= config.SIM_OUT_FOR_DELIVERY_DELAY_MS && !outForDeliveryAt) {
        outForDeliveryAt = new Date(placedMs + config.SIM_OUT_FOR_DELIVERY_DELAY_MS);
        nextStatus = 'OUT_FOR_DELIVERY';
        nextTransitionAt = new Date(placedMs + config.SIM_DELIVERED_DELAY_MS);
      }
      if (elapsed >= config.SIM_DELIVERED_DELAY_MS && !deliveredAt) {
        deliveredAt = new Date(placedMs + config.SIM_DELIVERED_DELAY_MS);
        nextStatus = 'DELIVERED';
        nextTransitionAt = null;
      }

      if (nextStatus !== o.status) {
        await this.db
          .update(orders)
          .set({
            status: nextStatus,
            acceptedAt,
            preparingAt,
            outForDeliveryAt,
            deliveredAt,
            nextTransitionAt,
            updatedAt: now
          })
          .where(and(eq(orders.id, o.id), eq(orders.status, o.status)));
        advanced += 1;
      }
    }

    return advanced;
  }
}
