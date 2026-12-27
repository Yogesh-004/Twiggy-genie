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

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
  _csrfRetried = false,
  _wakeRetriesLeft = 3
): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const isStateChanging = !['GET', 'HEAD', 'OPTIONS'].includes(method);
  const needsCsrf = isStateChanging && !isAuthBootstrapPath(path);
  const canRetryWake = !isStateChanging && _wakeRetriesLeft > 0;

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
      if (canRetryWake) {
        await sleepMs(4000);
        return apiFetch<T>(path, init, _csrfRetried, _wakeRetriesLeft - 1);
      }
      throw new Error(SERVER_WAKING_MESSAGE);
    }
    throw err;
  }

  if (res.status === 502 || res.status === 503 || res.status === 504) {
    if (canRetryWake) {
      await sleepMs(4000);
      return apiFetch<T>(path, init, _csrfRetried, _wakeRetriesLeft - 1);
    }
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

export function getOrderStreamUrl(orderId: string): string {
  return `${API_BASE}/api/orders/${encodeURIComponent(orderId)}/stream`;
}

export interface ChatStreamPayload {
  conversation_id: string;
  message_id: string;
  reply: string;
  mode: string;
  tool_traces: ToolTrace[];
  cart: CartView;
  pending_preview: OrderPreviewDTO | null;
  placed_order: OrderDTO | null;
  needs_second_confirmation: boolean;
}

/**
 * Streams a Genie Chat turn from POST /api/chat/stream via Server-Sent Events.
 * Emits `trace` events as tools execute, `delta` chunks as text arrives, and `done`
 * with the persisted DB-verified snapshot. Preserves single-flight CSRF recovery.
 */
export async function streamChat(
  body: Record<string, unknown>,
  handlers: {
    onTrace?: (trace: ToolTrace) => void;
    onDelta?: (text: string) => void;
  },
  _csrfRetried = false
): Promise<ChatStreamPayload> {
  if (!csrfToken) {
    await refreshCsrfToken();
  }

  const headers = new Headers({
    'Content-Type': 'application/json',
    Accept: 'text/event-stream'
  });
  if (csrfToken) {
    headers.set('X-CSRF-Token', csrfToken);
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/chat/stream`, {
      method: 'POST',
      headers,
      credentials: 'include',
      body: JSON.stringify(body)
    });
  } catch (err) {
    if (err instanceof TypeError) {
      throw new Error(SERVER_WAKING_MESSAGE);
    }
    throw err;
  }

  if (res.status === 502 || res.status === 503 || res.status === 504) {
    throw new Error(SERVER_WAKING_MESSAGE);
  }

  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const errObj = data.error as { message?: string; code?: string } | undefined;
    const msg = errObj?.message || `Request failed (${res.status})`;

    if (
      !_csrfRetried &&
      res.status === 403 &&
      errObj?.code === 'FORBIDDEN' &&
      /csrf/i.test(msg)
    ) {
      const fresh = await refreshCsrfToken();
      if (fresh) {
        return streamChat(body, handlers, true);
      }
      sessionExpiredHandler?.();
      throw new ApiError('Your session has expired. Please sign in again.', 401, 'UNAUTHENTICATED');
    }

    if (res.status === 401) {
      csrfToken = null;
      sessionExpiredHandler?.();
      throw new ApiError('Your session has expired. Please sign in again.', 401, 'UNAUTHENTICATED');
    }

    throw new ApiError(msg, res.status, errObj?.code);
  }

  const contentType = res.headers.get('content-type') ?? '';
  if (!res.body || !contentType.includes('text/event-stream')) {
    return (await res.json()) as ChatStreamPayload;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let donePayload: ChatStreamPayload | null = null;

  const processBlock = (block: string) => {
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const rawLine of block.split(/\r?\n/)) {
      if (rawLine.startsWith('event:')) {
        eventName = rawLine.slice(6).trim();
      } else if (rawLine.startsWith('data:')) {
        dataLines.push(rawLine.slice(5).trim());
      }
    }
    if (dataLines.length === 0) return;
    const rawData = dataLines.join('\n');
    const parsed = JSON.parse(rawData) as Record<string, unknown>;

    if (eventName === 'trace') {
      handlers.onTrace?.(parsed as unknown as ToolTrace);
    } else if (eventName === 'delta') {
      if (typeof parsed.text === 'string') handlers.onDelta?.(parsed.text);
    } else if (eventName === 'done') {
      donePayload = parsed as unknown as ChatStreamPayload;
    } else if (eventName === 'error') {
      throw new ApiError(
        typeof parsed.message === 'string' ? parsed.message : 'Streaming chat failed.',
        500,
        typeof parsed.code === 'string' ? parsed.code : 'STREAM_ERROR'
      );
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sepIdx = buffer.indexOf('\n\n');
    while (sepIdx !== -1) {
      const block = buffer.slice(0, sepIdx).trim();
      buffer = buffer.slice(sepIdx + 2);
      if (block) processBlock(block);
      sepIdx = buffer.indexOf('\n\n');
    }
  }

  if (buffer.trim()) {
    processBlock(buffer.trim());
  }

  if (!donePayload) {
    throw new Error('Chat stream ended before completion. Please try again.');
  }
  return donePayload;
}
