import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/server';
import type { PublicUser } from '../auth/service.js';
import type { CatalogService } from '../domain/search.js';
import type { CartService } from '../domain/cart.js';
import type { OrderService } from '../domain/orders.js';
import { DomainError } from '../domain/errors.js';
import { normalizeDiet } from '../domain/policy.js';

export interface DomainDeps {
  catalog: CatalogService;
  cart: CartService;
  orders: OrderService;
  enforceHours?: boolean;
}

const ErrorObjectSchema = z.object({
  ok: z.literal(false),
  error: z.object({
    code: z.string(),
    message: z.string(),
    next_step: z.string().optional(),
    details: z.record(z.string(), z.unknown()).optional()
  })
});

function mcpOk<T extends Record<string, unknown>>(payload: T) {
  return {
    structuredContent: payload,
    content: [{ type: 'text' as const, text: JSON.stringify(payload) }]
  };
}

function mcpErr(err: unknown) {
  const domErr =
    err instanceof DomainError
      ? err
      : new DomainError(
          'INTERNAL_ERROR',
          err instanceof Error ? err.message : 'Unexpected server error.'
        );
  const payload = domErr.toJSON();
  return {
    isError: true as const,
    structuredContent: payload,
    content: [{ type: 'text' as const, text: JSON.stringify(payload) }]
  };
}

// ---- Typed output schemas (success shapes mirror the domain DTOs exactly;
// every tool also accepts the shared structured error shape via withError) ----
const DietSchema = z.enum(['nonveg', 'egg', 'veg', 'vegan', 'jain']);
const VegTypeSchema = z.enum(['veg', 'egg', 'nonveg']);

const SafeDishOutputSchema = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: VegTypeSchema,
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  price_paise: z.number(),
  price_inr: z.number(),
  prep_minutes: z.number(),
  rating: z.number(),
  safe_for_user: z.boolean(),
  safety_notes: z.array(z.string()).optional()
}).passthrough();

const SafeRestaurantOutputSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  open_reason: z.string().optional(),
  price_band: z.number(),
  eta_minutes: z.number(),
  distance_km: z.number(),
  matching_dish_count: z.number(),
  sample_safe_dishes: z.array(SafeDishOutputSchema)
}).passthrough();

const MenuRestaurantOutputSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  open_reason: z.string().optional(),
  price_band: z.number(),
  eta_minutes: z.number(),
  distance_km: z.number()
}).passthrough();

const CartItemOutputSchema = z.object({
  dish_id: z.string(),
  name: z.string(),
  veg_type: VegTypeSchema,
  jain_friendly: z.boolean(),
  allergens: z.array(z.string()),
  quantity: z.number(),
  unit_price_paise: z.number(),
  unit_price_inr: z.number(),
  line_total_paise: z.number(),
  line_total_inr: z.number(),
  prep_minutes: z.number()
}).passthrough();

const SnapshotItemOutputSchema = z.object({
  dish_id: z.string(),
  name: z.string(),
  quantity: z.number(),
  unit_price_paise: z.number(),
  unit_price_inr: z.number(),
  line_total_paise: z.number(),
  line_total_inr: z.number()
}).passthrough();

const CartOutputSchema = z.object({
  cart_id: z.string().nullable(),
  restaurant: z.object({
    id: z.string(),
    name: z.string(),
    city: z.string(),
    cuisine: z.string(),
    open_hours: z.string(),
    is_open: z.boolean()
  }).passthrough().nullable(),
  items: z.array(CartItemOutputSchema),
  subtotal_paise: z.number(),
  delivery_fee_paise: z.number().optional(),
  platform_fee_paise: z.number().optional(),
  tax_paise: z.number().optional(),
  total_paise: z.number(),
  total_inr: z.number(),
  eta_minutes: z.number(),
  effective_constraints: z.object({
    diet: DietSchema.optional(),
    allergens: z.array(z.string()).optional(),
    maxTotalPaise: z.number().optional(),
    maxEtaMinutes: z.number().optional(),
    minSpice: z.number().optional(),
    maxSpice: z.number().optional()
  }).passthrough(),
  cart_hash: z.string().nullable().optional(),
  item_count: z.number()
}).passthrough();

const PreviewOutputSchema = z.object({
  preview_id: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  items: z.array(SnapshotItemOutputSchema),
  address: z.string(),
  subtotal_paise: z.number(),
  delivery_fee_paise: z.number(),
  platform_fee_paise: z.number(),
  tax_paise: z.number(),
  total_paise: z.number(),
  total_inr: z.number(),
  eta_minutes: z.number(),
  cart_hash: z.string(),
  requires_second_confirm: z.boolean(),
  high_value_threshold_inr: z.number(),
  first_confirmed: z.boolean(),
  second_confirmed: z.boolean(),
  expires_at: z.string()
}).passthrough();

const OrderOutputDtoSchema = z.object({
  order_id: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  status: z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']),
  items: z.array(SnapshotItemOutputSchema),
  address: z.string(),
  subtotal_paise: z.number(),
  delivery_fee_paise: z.number(),
  platform_fee_paise: z.number(),
  tax_paise: z.number(),
  total_paise: z.number(),
  total_inr: z.number(),
  eta_minutes: z.number(),
  cancellable: z.boolean(),
  cancel_reason: z.string().nullable(),
  timestamps: z.object({
    placed_at: z.string(),
    accepted_at: z.string().nullable(),
    preparing_at: z.string().nullable(),
    out_for_user_at: z.string().nullable().optional(),
    out_for_delivery_at: z.string().nullable(),
    delivered_at: z.string().nullable(),
    cancelled_at: z.string().nullable()
  }).passthrough(),
  next_transition_at: z.string().nullable()
}).passthrough();

const SearchRestaurantsOutputSchema = z.object({
  ok: z.literal(true),
  restaurants: z.array(SafeRestaurantOutputSchema),
  total_found: z.number(),
  effective_diet: DietSchema,
  effective_allergens: z.array(z.string()),
  unknown_allergens: z.array(z.string()),
  warnings: z.array(z.string())
}).passthrough();

const GetMenuOutputSchema = z.object({
  ok: z.literal(true),
  restaurant: MenuRestaurantOutputSchema,
  dishes: z.array(SafeDishOutputSchema),
  filtered_out_count: z.number(),
  effective_diet: DietSchema,
  effective_allergens: z.array(z.string())
}).passthrough();

const CartToolOutputSchema = z.object({
  ok: z.literal(true),
  cart: CartOutputSchema
}).passthrough();

const PreviewToolOutputSchema = z.object({
  ok: z.literal(true),
  preview: PreviewOutputSchema
}).passthrough();

const OrderToolOutputSchema = z.object({
  ok: z.literal(true),
  order: OrderOutputDtoSchema
}).passthrough();

/** Success schema OR the shared structured domain-error shape. */
function withError<T extends z.ZodTypeAny>(success: T) {
  return z.union([success, ErrorObjectSchema]);
}

export function createTwiggyMcpServer(deps: DomainDeps, authenticatedUser: PublicUser): McpServer {
  const server = new McpServer({
    name: 'twiggy-genie',
    version: '1.0.0'
  });

  // 1. search_restaurants
  server.registerTool(
    'search_restaurants',
    {
      title: 'Search Restaurants',
      description:
        'Search restaurants and matching dishes filtered by the authenticated user profile diet and allergen restrictions. Restaurant descriptions are never returned by this API.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: z.object({
        query: z.string().max(200).optional(),
        city: z.string().max(80).optional(),
        cuisine: z.string().max(80).optional(),
        veg_only: z.boolean().optional(),
        diet: z.enum(['nonveg', 'egg', 'veg', 'vegan', 'jain']).optional(),
        exclude_allergens: z.array(z.string().max(40)).max(20).optional(),
        max_price_inr: z.number().positive().max(10000).optional(),
        max_price_band: z.number().int().min(1).max(4).optional(),
        min_rating: z.number().min(0).max(5).optional(),
        max_eta_minutes: z.number().int().min(1).max(240).optional(),
        open_only: z.boolean().optional(),
        min_spice: z.number().int().min(0).max(5).optional(),
        max_spice: z.number().int().min(0).max(5).optional(),
        limit: z.number().int().min(1).max(30).optional()
      }),
      outputSchema: withError(SearchRestaurantsOutputSchema)
    },
    async (args) => {
      try {
        const res = await deps.catalog.searchRestaurants(authenticatedUser, {
          query: args.query,
          city: args.city,
          cuisine: args.cuisine,
          vegOnly: args.veg_only,
          diet: args.diet ? normalizeDiet(args.diet) : undefined,
          excludeAllergens: args.exclude_allergens,
          maxPricePaise: args.max_price_inr !== undefined ? Math.round(args.max_price_inr * 100) : undefined,
          maxPriceBand: args.max_price_band,
          minRating: args.min_rating,
          maxEtaMinutes: args.max_eta_minutes,
          openOnly: args.open_only,
          minSpice: args.min_spice,
          maxSpice: args.max_spice,
          limit: args.limit,
          enforceHours: deps.enforceHours
        });
        return mcpOk({ ok: true, ...res });
      } catch (err) {
        return mcpErr(err);
      }
    }
  );

  // 2. get_menu
  server.registerTool(
    'get_menu',
    {
      title: 'Get Restaurant Menu',
      description:
        'Retrieve the menu for a specific restaurant_id (e.g. R001). Automatically filters out dishes unsafe for the authenticated user diet and allergen profile; unsafe dishes are never returned.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: z.object({
        restaurant_id: z.string().min(1).max(20),
        query: z.string().max(120).optional()
      }),
      outputSchema: withError(GetMenuOutputSchema)
    },
    async (args) => {
      try {
        const res = await deps.catalog.getMenu(authenticatedUser, args.restaurant_id, {
          query: args.query,
          enforceHours: deps.enforceHours
        });
        return mcpOk({ ok: true, ...res });
      } catch (err) {
        return mcpErr(err);
      }
    }
  );

  // 3. add_to_cart
  server.registerTool(
    'add_to_cart',
    {
      title: 'Add or Update Cart Item',
      description:
        'Set the absolute quantity (0 to remove) of a dish_id (e.g. D0001) in the authenticated user cart. Enforces open status, dietary & allergen safety, single-restaurant cart, and budget limits.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: z.object({
        dish_id: z.string().min(1).max(20),
        quantity: z.number().int().min(0).max(50),
        replace_cart: z.boolean().optional(),
        max_total_inr: z.number().positive().max(50000).optional(),
        max_eta_minutes: z.number().int().min(1).max(240).optional(),
        exclude_allergens: z.array(z.string().max(40)).max(20).optional(),
        diet: z.enum(['nonveg', 'egg', 'veg', 'vegan', 'jain']).optional()
      }),
      outputSchema: withError(CartToolOutputSchema)
    },
    async (args) => {
      try {
        const cart = await deps.cart.addToCart(authenticatedUser, {
          dishId: args.dish_id,
          quantity: args.quantity,
          replaceCart: args.replace_cart,
          enforceHours: deps.enforceHours,
          extraConstraints: {
            diet: args.diet ? normalizeDiet(args.diet) : undefined,
            allergens: args.exclude_allergens,
            maxTotalPaise: args.max_total_inr !== undefined ? Math.round(args.max_total_inr * 100) : undefined,
            maxEtaMinutes: args.max_eta_minutes
          }
        });
        return mcpOk({ ok: true, cart });
      } catch (err) {
        return mcpErr(err);
      }
    }
  );

  // 4. view_cart
  server.registerTool(
    'view_cart',
    {
      title: 'View Cart',
      description: 'Return the authenticated user current cart, line totals in paise/INR, ETA, and effective safety constraints.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: z.object({}),
      outputSchema: withError(CartToolOutputSchema)
    },
    async () => {
      try {
        const cart = await deps.cart.getCartView(authenticatedUser, deps.enforceHours);
        return mcpOk({ ok: true, cart });
      } catch (err) {
        return mcpErr(err);
      }
    }
  );

  // 5. preview_order
  server.registerTool(
    'preview_order',
    {
      title: 'Preview Order',
      description:
        'Generate an expiring, hash-bound order preview for the authenticated user cart including items, totals, address, ETA, and high-value confirmation flag (> ₹2,000). Does NOT place the order.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      inputSchema: z.object({
        address: z.string().max(300).optional()
      }),
      outputSchema: withError(PreviewToolOutputSchema)
    },
    async (args) => {
      try {
        const preview = await deps.orders.previewOrder(authenticatedUser, {
          address: args.address,
          enforceHours: deps.enforceHours
        });
        return mcpOk({ ok: true, preview });
      } catch (err) {
        return mcpErr(err);
      }
    }
  );

  // 6. place_order
  server.registerTool(
    'place_order',
    {
      title: 'Place Order',
      description:
        'Transactionally place an order from a valid preview_id after explicit user confirmation. Orders above ₹2,000 (requires_second_confirm) need TWO separate calls: the first records the first confirmation and returns HIGH_VALUE_CONFIRMATION_REQUIRED telling you to ask the user again; only a second call with high_value_confirm: true may place it. Replaying with the same preview_id or idempotency_key returns the original order.',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
      inputSchema: z.object({
        preview_id: z.string().min(1).max(64),
        confirm: z.boolean(),
        high_value_confirm: z.boolean().optional(),
        idempotency_key: z.string().max(80).optional()
      }),
      outputSchema: withError(OrderToolOutputSchema)
    },
    async (args) => {
      try {
        const order = await deps.orders.placeOrder(authenticatedUser, {
          previewId: args.preview_id,
          confirm: args.confirm,
          highValueConfirm: args.high_value_confirm,
          idempotencyKey: args.idempotency_key,
          enforceHours: deps.enforceHours
        });
        return mcpOk({ ok: true, order });
      } catch (err) {
        return mcpErr(err);
      }
    }
  );

  // 7. track_order
  server.registerTool(
    'track_order',
    {
      title: 'Track Order',
      description: 'Return real-time simulated lifecycle status and timestamps for an order belonging to the authenticated user.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: z.object({
        order_id: z.string().min(1).max(64)
      }),
      outputSchema: withError(OrderToolOutputSchema)
    },
    async (args) => {
      try {
        const order = await deps.orders.trackOrder(authenticatedUser.id, args.order_id);
        return mcpOk({ ok: true, order });
      } catch (err) {
        return mcpErr(err);
      }
    }
  );

  // 8. cancel_order
  server.registerTool(
    'cancel_order',
    {
      title: 'Cancel Order',
      description: 'Cancel an order belonging to the authenticated user if it is still in PLACED or ACCEPTED state.',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
      inputSchema: z.object({
        order_id: z.string().min(1).max(64),
        reason: z.string().max(200).optional()
      }),
      outputSchema: withError(OrderToolOutputSchema)
    },
    async (args) => {
      try {
        const order = await deps.orders.cancelOrder(authenticatedUser.id, args.order_id, args.reason);
        return mcpOk({ ok: true, order });
      } catch (err) {
        return mcpErr(err);
      }
    }
  );

  return server;
}
