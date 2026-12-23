export type DietType = 'nonveg' | 'egg' | 'veg' | 'jain';

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  diet: DietType;
  allergens: string[];
  city: string;
  address: string;
  addressLat: number | null;
  addressLng: number | null;
  budgetPaise: number | null;
}

export interface ToolTrace {
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  durationMs: number;
  summary?: string;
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
  total_paise: number;
  total_inr: number;
  eta_minutes: number;
  item_count: number;
}

export interface OrderPreviewDTO {
  preview_id: string;
  restaurant_id: string;
  restaurant_name: string;
  items: Array<{
    dish_id: string;
    name: string;
    quantity: number;
    unit_price_inr: number;
    line_total_inr: number;
  }>;
  address: string;
  total_inr: number;
  eta_minutes: number;
  requires_second_confirm: boolean;
  high_value_threshold_inr: number;
  first_confirmed: boolean;
  expires_at: string;
}

export interface OrderDTO {
  order_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: 'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';
  items: Array<{
    dish_id: string;
    name: string;
    quantity: number;
    unit_price_inr: number;
    line_total_inr: number;
  }>;
  address: string;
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
}

export interface ApiTokenInfo {
  id: string;
  name: string;
  prefix: string;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

const API_BASE = ((import.meta as { env?: Record<string, string> }).env?.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

/** Shown when the free-tier backend is asleep/restarting instead of a raw "Failed to fetch". */
export const SERVER_WAKING_MESSAGE =
  'Our server is waking up. Please wait approximately 30 seconds, then try again.';

let csrfToken: string | null = null;

export function setCsrfToken(tok: string | null) {
  csrfToken = tok;
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const method = (init.method ?? 'GET').toUpperCase();
  if (csrfToken && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    headers.set('X-CSRF-Token', csrfToken);
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers,
      credentials: 'include'
    });
  } catch (err) {
    // Network-level rejection (e.g. proxy 502 with no CORS headers while Render wakes the service)
    if (err instanceof TypeError) {
      throw new Error(SERVER_WAKING_MESSAGE);
    }
    throw err;
  }

  if (res.status === 502 || res.status === 503 || res.status === 504) {
    throw new Error(SERVER_WAKING_MESSAGE);
  }

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const errObj = data.error as { message?: string; code?: string } | undefined;
    throw new Error(errObj?.message || `Request failed (${res.status})`);
  }
  return data as T;
}

export function getMcpEndpointUrl(): string {
  if (API_BASE) return `${API_BASE}/mcp`;
  return `${window.location.origin}/mcp`;
}
