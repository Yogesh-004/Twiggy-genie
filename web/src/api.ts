export type DietType = 'nonveg' | 'egg' | 'veg' | 'vegan' | 'jain';

export function formatDietLabel(diet: DietType): string {
  switch (diet) {
    case 'nonveg':
      return 'All cuisines';
    case 'veg':
      return 'Vegetarian';
    case 'vegan':
      return 'Vegan';
    case 'egg':
      return 'Eggetarian';
    case 'jain':
      return 'Jain';
  }
}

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
let csrfRefreshPromise: Promise<string | null> | null = null;
let sessionExpiredHandler: (() => void) | null = null;

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function setCsrfToken(tok: string | null) {
  csrfToken = tok;
}

export function setSessionExpiredHandler(handler: (() => void) | null) {
  sessionExpiredHandler = handler;
}

function isAuthBootstrapPath(path: string): boolean {
  return (
    path === '/api/auth/login' ||
    path === '/api/auth/signup' ||
    path === '/api/auth/me' ||
    path === '/api/eval/token'
  );
}

/**
 * Single-flight CSRF synchronization against the current HttpOnly session cookie.
 * Never bypasses CSRF or authentication; simply keeps the in-memory token in sync
 * across page refreshes, tab switches, and session rotations.
 */
export async function refreshCsrfToken(): Promise<string | null> {
  if (csrfRefreshPromise) return csrfRefreshPromise;

  csrfRefreshPromise = (async () => {
    try {
      const res = await fetch(`${API_BASE}/api/auth/me`, {
        method: 'GET',
        credentials: 'include'
      });
      if (res.status === 401) {
        csrfToken = null;
        return null;
      }
      if (!res.ok) return null;
      const data = (await res.json().catch(() => ({}))) as { csrf_token?: string | null };
      const next = typeof data.csrf_token === 'string' && data.csrf_token ? data.csrf_token : null;
      csrfToken = next;
      return next;
    } catch {
      return null;
    } finally {
      csrfRefreshPromise = null;
    }
  })();

  return csrfRefreshPromise;
}

export async function apiFetch<T>(path: string, init: RequestInit = {}, _csrfRetried = false): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const isStateChanging = !['GET', 'HEAD', 'OPTIONS'].includes(method);
  const needsCsrf = isStateChanging && !isAuthBootstrapPath(path);

  if (needsCsrf && !csrfToken) {
    await refreshCsrfToken();
  }

  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (csrfToken && isStateChanging) {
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
    const msg = errObj?.message || `Request failed (${res.status})`;

    // If the CSRF token became stale (e.g. concurrent tab login/logout or rotation),
    // resync once against the active HttpOnly session cookie and retry.
    // requireCsrf rejects before handlers execute, so retrying once is side-effect-free.
    if (
      needsCsrf &&
      !_csrfRetried &&
      res.status === 403 &&
      errObj?.code === 'FORBIDDEN' &&
      /csrf/i.test(msg)
    ) {
      const fresh = await refreshCsrfToken();
      if (fresh) {
        return apiFetch<T>(path, init, true);
      }
      sessionExpiredHandler?.();
      throw new ApiError('Your session has expired. Please sign in again.', 401, 'UNAUTHENTICATED');
    }

    if (res.status === 401 && !isAuthBootstrapPath(path)) {
      csrfToken = null;
      sessionExpiredHandler?.();
      throw new ApiError('Your session has expired. Please sign in again.', 401, 'UNAUTHENTICATED');
    }

    throw new ApiError(msg, res.status, errObj?.code);
  }
  return data as T;
}

export function getMcpEndpointUrl(): string {
  if (API_BASE) return `${API_BASE}/mcp`;
  return `${window.location.origin}/mcp`;
}
