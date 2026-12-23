import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  MessageSquare,
  Package,
  ShieldCheck,
  User as UserIcon,
  ShoppingBag,
  Send,
  LogOut,
  Plus,
  KeyRound,
  Copy,
  Check,
  Mic,
  MicOff,
  AlertTriangle,
  RefreshCw,
  Volume2,
  VolumeX
} from 'lucide-react';
import {
  apiFetch,
  getMcpEndpointUrl,
  setCsrfToken,
  SERVER_WAKING_MESSAGE,
  type ApiTokenInfo,
  type CartView,
  type DietType,
  type OrderDTO,
  type OrderPreviewDTO,
  type ToolTrace,
  type UserProfile
} from './api';

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const ALLERGEN_OPTIONS = ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish'];
const STATUS_STEPS = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolTraces: ToolTrace[];
  mode?: string;
  pendingPreview?: OrderPreviewDTO | null;
  needsSecondConfirm?: boolean;
  placedOrder?: OrderDTO | null;
}

type ViewKey = 'chat' | 'orders' | 'profile';

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={idx}
          style={{
            background: '#f0ede7',
            padding: '1px 5px',
            borderRadius: 4,
            fontSize: '0.92em',
            fontFamily: 'ui-monospace, Menlo, monospace'
          }}
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export function App() {
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [view, setView] = useState<ViewKey>('chat');

  const [cart, setCart] = useState<CartView | null>(null);
  const [orders, setOrders] = useState<OrderDTO[]>([]);
  const [tokens, setTokens] = useState<ApiTokenInfo[]>([]);

  const [conversationId, setConversationId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [speechOn, setSpeechOn] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  // One idempotency key per preview: reused across retries so a resubmitted
  // confirmation can never create a duplicate order (backend dedupes on it).
  const confirmKeysRef = useRef<Map<string, string>>(new Map());
  const getConfirmKey = (previewId: string): string => {
    const existing = confirmKeysRef.current.get(previewId);
    if (existing) return existing;
    const key = crypto.randomUUID();
    confirmKeysRef.current.set(previewId, key);
    return key;
  };

  const loadCart = useCallback(async () => {
    try {
      const res = await apiFetch<{ cart: CartView }>('/api/cart');
      setCart(res.cart);
    } catch {
      // Ignore silent background cart error
    }
  }, []);

  const loadOrders = useCallback(async () => {
    try {
      const res = await apiFetch<{ orders: OrderDTO[] }>('/api/orders');
      setOrders(res.orders);
    } catch {
      // Ignore
    }
  }, []);

  const loadTokens = useCallback(async () => {
    try {
      const res = await apiFetch<{ tokens: ApiTokenInfo[] }>('/api/tokens');
      setTokens(res.tokens);
    } catch {
      // Ignore
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const res = await apiFetch<{ user: UserProfile; csrf_token: string | null }>('/api/auth/me');
        setCsrfToken(res.csrf_token);
        setUser(res.user);
        await Promise.all([loadCart(), loadOrders(), loadTokens()]);
      } catch {
        setUser(null);
      } finally {
        setBooting(false);
      }
    })();
  }, [loadCart, loadOrders, loadTokens]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  // Speech output (optional, off by default): read the newest assistant reply aloud.
  useEffect(() => {
    if (!speechOn || !('speechSynthesis' in window)) return;
    const last = [...messages].reverse().find((m) => m.role === 'assistant');
    if (!last?.content) return;
    const plain = last.content.replace(/\*\*/g, '').replace(/[`*_>#]/g, '').trim();
    if (!plain) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(plain.slice(0, 600));
    utter.rate = 1;
    window.speechSynthesis.speak(utter);
  }, [messages, speechOn]);

  const toggleSpeech = () => {
    setSpeechOn((on) => {
      if (on && 'speechSynthesis' in window) window.speechSynthesis.cancel();
      return !on;
    });
  };

  // Poll active orders automatically on the Orders view
  useEffect(() => {
    if (!user || view !== 'orders') return;
    const hasActive = orders.some((o) =>
      ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY'].includes(o.status)
    );
    if (!hasActive) return;
    const t = setInterval(() => void loadOrders(), 5000);
    return () => clearInterval(t);
  }, [user, view, orders, loadOrders]);

  const handleAuthSuccess = async (nextUser: UserProfile, csrf: string) => {
    setCsrfToken(csrf);
    setUser(nextUser);
    setMessages([]);
    setConversationId(undefined);
    await Promise.all([loadCart(), loadOrders(), loadTokens()]);
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore
    }
    setCsrfToken(null);
    setUser(null);
    setCart(null);
    setOrders([]);
    setTokens([]);
    setMessages([]);
    setConversationId(undefined);
  };

  const sendChat = async (
    text: string,
    confirmOpts?: { previewId: string; highValueConfirm?: boolean }
  ) => {
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    setChatError(null);
    setSending(true);

    const tempUserMsg: ChatMessage = {
      id: `local_${Date.now()}`,
      role: 'user',
      content: trimmed,
      toolTraces: []
    };
    setMessages((prev) => [...prev, tempUserMsg]);
    if (!confirmOpts) setInput('');

    try {
      const idempotencyKey = confirmOpts ? getConfirmKey(confirmOpts.previewId) : undefined;
      const res = await apiFetch<{
        conversation_id: string;
        message_id: string;
        reply: string;
        mode: string;
        tool_traces: ToolTrace[];
        cart: CartView;
        pending_preview: OrderPreviewDTO | null;
        placed_order: OrderDTO | null;
        needs_second_confirmation: boolean;
      }>('/api/chat', {
        method: 'POST',
        body: JSON.stringify({
          message: trimmed,
          conversation_id: conversationId,
          confirm_preview_id: confirmOpts?.previewId,
          high_value_confirm: confirmOpts?.highValueConfirm,
          idempotency_key: idempotencyKey
        })
      });

      setConversationId(res.conversation_id);
      setCart(res.cart);
      setMessages((prev) => [
        ...prev,
        {
          id: res.message_id,
          role: 'assistant',
          content: res.reply,
          toolTraces: res.tool_traces ?? [],
          mode: res.mode,
          pendingPreview: res.pending_preview,
          needsSecondConfirm: res.needs_second_confirmation,
          placedOrder: res.placed_order
        }
      ]);

      if (res.placed_order) {
        if (confirmOpts) confirmKeysRef.current.delete(confirmOpts.previewId);
        void loadOrders();
      }
    } catch (err) {
      if (confirmOpts && err instanceof Error && err.message === SERVER_WAKING_MESSAGE) {
        // Ambiguous outcome: the confirmation may or may not have been processed.
        // Never auto-retry blindly — refresh Orders so the user can see whether it landed.
        // A manual retry reuses the same idempotency key, so it cannot duplicate the order.
        void loadOrders();
        setChatError(
          `${SERVER_WAKING_MESSAGE} We could not confirm whether your order went through — please check the Orders page before retrying. If it is not there, confirming again is safe and will not create a duplicate.`
        );
      } else {
        setChatError(err instanceof Error ? err.message : 'Unable to reach Twiggy Genie server.');
      }
    } finally {
      setSending(false);
    }
  };

  const handleVoiceToggle = () => {
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionInstance; webkitSpeechRecognition?: new () => SpeechRecognitionInstance }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionInstance }).webkitSpeechRecognition;
    if (!SpeechRec) {
      setChatError('Voice input is not supported in this browser. Please type your request.');
      return;
    }
    const rec = new SpeechRec();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.onstart = () => setListening(true);
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    rec.onresult = (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => {
      const transcript = e.results?.[0]?.[0]?.transcript;
      if (transcript) setInput(transcript);
    };
    rec.start();
  };

  const updateCartQty = async (dishId: string, quantity: number) => {
    try {
      const res = await apiFetch<{ cart: CartView }>('/api/cart/items', {
        method: 'POST',
        body: JSON.stringify({ dish_id: dishId, quantity })
      });
      setCart(res.cart);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Could not update cart.');
    }
  };

  const clearCart = async () => {
    try {
      const res = await apiFetch<{ cart: CartView }>('/api/cart', { method: 'DELETE' });
      setCart(res.cart);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Could not clear cart.');
    }
  };

  const requestPreviewFromCart = async () => {
    await sendChat('preview my order');
  };

  if (booting) {
    return (
      <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>
        Loading Twiggy Genie…
      </div>
    );
  }

  if (!user) {
    return <AuthScreen onSuccess={handleAuthSuccess} />;
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand-mark">
          <span className="brand-dot">T</span>
          <span>Twiggy Genie</span>
        </div>

        <button
          className="btn btn-secondary btn-full"
          onClick={() => {
            setView('chat');
            setMessages([]);
            setConversationId(undefined);
            setChatError(null);
          }}
        >
          <Plus size={15} /> New order chat
        </button>

        <nav className="nav-group">
          <button className={`nav-item ${view === 'chat' ? 'active' : ''}`} onClick={() => setView('chat')}>
            <MessageSquare size={16} /> Genie Chat
          </button>
          <button
            className={`nav-item ${view === 'orders' ? 'active' : ''}`}
            onClick={() => {
              setView('orders');
              void loadOrders();
            }}
          >
            <Package size={16} /> Orders ({orders.length})
          </button>
          <button
            className={`nav-item ${view === 'profile' ? 'active' : ''}`}
            onClick={() => {
              setView('profile');
              void loadTokens();
            }}
          >
            <UserIcon size={16} /> Profile & MCP
          </button>
        </nav>

        <div className="safety-card">
          <div className="label">Active Safety Guard</div>
          <div style={{ fontWeight: 600, fontSize: 13 }}>{user.name}</div>
          <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>{user.city}</div>
          <div className="pill-row">
            <span className="pill safe">
              <ShieldCheck size={11} /> {user.diet.toUpperCase()}
            </span>
            {user.allergens.map((a) => (
              <span key={a} className="pill danger">
                No {a}
              </span>
            ))}
            {user.budgetPaise ? (
              <span className="pill warn">≤ ₹{Math.round(user.budgetPaise / 100)}</span>
            ) : null}
          </div>
          <button
            className="btn btn-secondary btn-sm btn-full"
            style={{ marginTop: 12 }}
            onClick={() => void handleLogout()}
          >
            <LogOut size={13} /> Sign out
          </button>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div>
            <h2 style={{ fontSize: 17 }}>
              {view === 'chat'
                ? 'Order Assistant'
                : view === 'orders'
                  ? 'Order History & Live Tracking'
                  : 'Profile & MCP Integration'}
            </h2>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="pill safe">
              <ShieldCheck size={12} /> Server-verified safety
            </span>
            <span className="pill">
              <ShoppingBag size={12} /> {cart?.item_count ?? 0} item{(cart?.item_count ?? 0) === 1 ? '' : 's'}
            </span>
          </div>
        </header>

        {view === 'chat' && (
          <div className="chat-layout">
            <section className="chat-pane">
              <div className="messages-scroll">
                {messages.length === 0 && (
                  <div style={{ maxWidth: 560, margin: '48px auto', textAlign: 'center' }}>
                    <h1 style={{ fontSize: 28, marginBottom: 10 }}>What are you craving today?</h1>
                    <p style={{ color: 'var(--text-muted)', margin: 0 }}>
                      Every recommendation is checked against your <strong>{user.diet}</strong> diet
                      {user.allergens.length > 0 ? ` and avoids ${user.allergens.join(', ')}` : ''}. Orders are never placed without your explicit confirmation.
                    </p>
                    <div className="quick-prompts" style={{ justifyContent: 'center' }}>
                      {[
                        'Order something spicy under 300',
                        'Get me a light jain lunch',
                        'A vegetarian dinner without dairy under 350',
                        'A dessert under 150',
                        'Something nice'
                      ].map((p) => (
                        <button key={p} className="quick-chip" onClick={() => void sendChat(p)}>
                          {p}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {messages.map((m) => (
                  <div key={m.id} className={`msg-row ${m.role}`}>
                    <div className="msg-bubble">{renderInlineMarkdown(m.content)}</div>

                    {m.toolTraces.length > 0 && (
                      <div className="trace-strip">
                        {m.toolTraces.map((tr, i) => (
                          <span key={i} className={`trace-chip ${tr.ok ? '' : 'err'}`}>
                            {tr.tool} ({tr.durationMs}ms){tr.ok ? '' : ' ✕'}
                          </span>
                        ))}
                      </div>
                    )}

                    {m.pendingPreview && (
                      <div className={`preview-card ${m.pendingPreview.requires_second_confirm ? 'high-value' : ''}`}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                          <strong>Order Preview · {m.pendingPreview.restaurant_name}</strong>
                          <span className="pill">ETA {m.pendingPreview.eta_minutes}m</span>
                        </div>
                        {m.pendingPreview.requires_second_confirm && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--warn)', fontSize: 12, fontWeight: 600, marginBottom: 8 }}>
                            <AlertTriangle size={14} /> High-value order (&gt; ₹{m.pendingPreview.high_value_threshold_inr}) — requires separate second confirmation.
                          </div>
                        )}
                        <div style={{ fontSize: 13, marginBottom: 8 }}>
                          {m.pendingPreview.items.map((it) => (
                            <div key={it.dish_id} style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0' }}>
                              <span>{it.quantity}× {it.name}</span>
                              <span>₹{it.line_total_inr}</span>
                            </div>
                          ))}
                          <div style={{ borderTop: '1px solid rgba(0,0,0,0.1)', marginTop: 6, paddingTop: 6, display: 'flex', justifyContent: 'space-between', fontWeight: 700 }}>
                            <span>Total Payable</span>
                            <span>₹{m.pendingPreview.total_inr}</span>
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
                            Deliver to: {m.pendingPreview.address}
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button
                            className="btn btn-primary btn-sm"
                            disabled={sending}
                            onClick={() =>
                              void sendChat(
                                m.needsSecondConfirm ? 'Yes, confirm high-value order' : 'Yes, confirm order',
                                {
                                  previewId: m.pendingPreview!.preview_id,
                                  highValueConfirm: Boolean(m.needsSecondConfirm)
                                }
                              )
                            }
                          >
                            {m.needsSecondConfirm ? 'Confirm High-Value Order (2nd Confirm)' : 'Confirm & Place Order'}
                          </button>
                          <button
                            className="btn btn-secondary btn-sm"
                            disabled={sending}
                            onClick={() => void sendChat('No, cancel')}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}

                    {m.placedOrder && (
                      <div className="card" style={{ marginTop: 8, maxWidth: 460 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <strong style={{ fontSize: 13 }}>Order {m.placedOrder.order_id}</strong>
                          <span className="pill safe">{m.placedOrder.status}</span>
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                          {m.placedOrder.restaurant_name} · ₹{m.placedOrder.total_inr} · ETA {m.placedOrder.eta_minutes} min
                        </div>
                        <button
                          className="btn btn-secondary btn-sm"
                          style={{ marginTop: 10 }}
                          onClick={() => {
                            setView('orders');
                            void loadOrders();
                          }}
                        >
                          Track live status
                        </button>
                      </div>
                    )}
                  </div>
                ))}

                {sending && (
                  <div className="msg-row assistant">
                    <div className="msg-bubble" style={{ color: 'var(--text-muted)' }}>
                      Checking safe menus and prices…
                    </div>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>

              <div className="composer">
                {chatError && <div className="alert alert-error">{chatError}</div>}
                <form
                  className="composer-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void sendChat(input);
                  }}
                >
                  <button
                    type="button"
                    className="btn btn-secondary"
                    title="Voice input (optional)"
                    onClick={handleVoiceToggle}
                  >
                    {listening ? <MicOff size={16} color="#b91c1c" /> : <Mic size={16} />}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    title={speechOn ? 'Disable speech output' : 'Enable speech output (reads Genie replies aloud)'}
                    aria-pressed={speechOn}
                    onClick={toggleSpeech}
                  >
                    {speechOn ? <Volume2 size={16} color="#15803d" /> : <VolumeX size={16} />}
                  </button>
                  <input
                    className="composer-input"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder="Ask for a meal (e.g. 'spicy veg under 300, no peanuts')…"
                    disabled={sending}
                  />
                  <button className="btn btn-primary" type="submit" disabled={sending || !input.trim()}>
                    <Send size={15} /> Send
                  </button>
                </form>
              </div>
            </section>

            <aside className="cart-pane">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <h3 style={{ fontSize: 15 }}>Your Cart</h3>
                {cart && cart.item_count > 0 && (
                  <button className="btn btn-secondary btn-sm" onClick={() => void clearCart()}>
                    Clear
                  </button>
                )}
              </div>

              {!cart || cart.items.length === 0 ? (
                <div className="card" style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '28px 16px' }}>
                  <ShoppingBag size={24} style={{ opacity: 0.4, marginBottom: 8 }} />
                  <div>Your cart is empty.</div>
                  <div style={{ fontSize: 12, marginTop: 4 }}>Ask Genie for safe dish suggestions in {user.city}.</div>
                </div>
              ) : (
                <>
                  <div className="card" style={{ padding: 14 }}>
                    <div style={{ fontWeight: 700, fontSize: 13 }}>{cart.restaurant?.name}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 8 }}>
                      {cart.restaurant?.cuisine} · ETA ~{cart.eta_minutes} min
                    </div>

                    {cart.items.map((item) => (
                      <div key={item.dish_id} className="cart-item">
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 13 }}>{item.name}</div>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            ₹{item.unit_price_inr} each
                          </div>
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
                          <div className="qty-controls">
                            <button className="qty-btn" onClick={() => void updateCartQty(item.dish_id, item.quantity - 1)}>
                              −
                            </button>
                            <span style={{ minWidth: 16, textAlign: 'center', fontSize: 12 }}>{item.quantity}</span>
                            <button className="qty-btn" onClick={() => void updateCartQty(item.dish_id, item.quantity + 1)}>
                              +
                            </button>
                          </div>
                          <div style={{ fontSize: 12, fontWeight: 600 }}>₹{item.line_total_inr}</div>
                        </div>
                      </div>
                    ))}

                    <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 12, fontWeight: 700 }}>
                      <span>Total</span>
                      <span>₹{cart.total_inr}</span>
                    </div>

                    <button
                      className="btn btn-primary btn-full"
                      style={{ marginTop: 14 }}
                      disabled={sending}
                      onClick={() => void requestPreviewFromCart()}
                    >
                      Preview Order
                    </button>
                  </div>
                </>
              )}
            </aside>
          </div>
        )}

        {view === 'orders' && <OrdersView orders={orders} onRefresh={loadOrders} />}
        {view === 'profile' && (
          <ProfileView
            user={user}
            tokens={tokens}
            onUserUpdated={(u) => setUser(u)}
            onTokensChanged={loadTokens}
          />
        )}
      </main>
    </div>
  );
}

function AuthScreen({
  onSuccess
}: {
  onSuccess: (user: UserProfile, csrf: string) => Promise<void>;
}) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [diet, setDiet] = useState<DietType>('veg');
  const [allergens, setAllergens] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const path = mode === 'login' ? '/api/auth/login' : '/api/auth/signup';
      const body =
        mode === 'login'
          ? { email, password }
          : { email, password, name, city, diet, allergens };
      const res = await apiFetch<{ user: UserProfile; csrf_token: string }>(path, {
        method: 'POST',
        body: JSON.stringify(body)
      });
      await onSuccess(res.user, res.csrf_token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-shell">
      <div className="auth-hero">
        <div className="brand-mark">
          <span className="brand-dot">T</span>
          <span>Twiggy Genie</span>
        </div>

        <div>
          <h1>Food ordering that never gambles with your diet or allergies.</h1>
          <p>
            Deterministic safety enforcement in PostgreSQL, hardened against prompt injections, with explicit confirmation before every order — powered by our MCP v2 commerce server.
          </p>
          <div className="trust-grid">
            <div className="trust-card">
              <strong>120 Restaurants</strong>
              <span>3,000 real menu items across 6 Indian cities.</span>
            </div>
            <div className="trust-card">
              <strong>Fail-Closed Safety</strong>
              <span>Strict diet, allergen synonyms, and injection sanitization.</span>
            </div>
            <div className="trust-card">
              <strong>Human Approval Gate</strong>
              <span>Double confirmation enforced above ₹2,000.</span>
            </div>
          </div>
        </div>

        <div style={{ fontSize: 12, color: '#a89f96' }}>India AI Open · Round 2 Build</div>
      </div>

      <div className="auth-panel">
        <div className="auth-card">
          <h2 style={{ fontSize: 22 }}>{mode === 'login' ? 'Welcome back' : 'Create your account'}</h2>
          <p style={{ color: 'var(--text-muted)', margin: '6px 0 0' }}>
            {mode === 'login'
              ? 'Sign in to access your cart, preferences, and MCP tokens.'
              : 'Set your dietary preferences once — enforced across every order.'}
          </p>

          <div className="tab-switch">
            <button type="button" className={`tab-btn ${mode === 'login' ? 'active' : ''}`} onClick={() => setMode('login')}>
              Sign in
            </button>
            <button type="button" className={`tab-btn ${mode === 'signup' ? 'active' : ''}`} onClick={() => setMode('signup')}>
              Create account
            </button>
          </div>

          {error && <div className="alert alert-error">{error}</div>}

          <form onSubmit={(e) => void submit(e)}>
            {mode === 'signup' && (
              <div className="field">
                <label>Full Name</label>
                <input className="input" value={name} onChange={(e) => setName(e.target.value)} required placeholder="Aarav Sharma" />
              </div>
            )}
            <div className="field">
              <label>Email</label>
              <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="you@example.com" />
            </div>
            <div className="field">
              <label>Password</label>
              <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} placeholder="At least 8 characters" />
            </div>

            {mode === 'signup' && (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <div className="field">
                    <label>City</label>
                    <select className="select" value={city} onChange={(e) => setCity(e.target.value)}>
                      {CITIES.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </div>
                  <div className="field">
                    <label>Diet</label>
                    <select className="select" value={diet} onChange={(e) => setDiet(e.target.value as DietType)}>
                      <option value="nonveg">Non-Veg</option>
                      <option value="egg">Eggetarian</option>
                      <option value="veg">Vegetarian</option>
                      <option value="jain">Jain</option>
                    </select>
                  </div>
                </div>
                <div className="field">
                  <label>Allergens to block</label>
                  <div className="chip-grid">
                    {ALLERGEN_OPTIONS.map((a) => (
                      <button
                        type="button"
                        key={a}
                        className={`toggle-chip ${allergens.includes(a) ? 'selected' : ''}`}
                        onClick={() => toggleAllergen(a)}
                      >
                        {a}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            <button className="btn btn-primary btn-full" type="submit" disabled={busy}>
              {busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

function OrdersView({
  orders,
  onRefresh
}: {
  orders: OrderDTO[];
  onRefresh: () => Promise<void>;
}) {
  const [error, setError] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const cancel = async (orderId: string) => {
    setError(null);
    setCancellingId(orderId);
    try {
      await apiFetch(`/api/orders/${orderId}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Cancelled from tracking screen' })
      });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel order.');
    } finally {
      setCancellingId(null);
    }
  };

  return (
    <div className="page-scroll">
      <div className="page-inner">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ fontSize: 18 }}>Your Orders</h3>
          <button className="btn btn-secondary btn-sm" onClick={() => void onRefresh()}>
            <RefreshCw size={13} /> Refresh
          </button>
        </div>

        {error && <div className="alert alert-error">{error}</div>}

        {orders.length === 0 ? (
          <div className="card" style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 40 }}>
            No orders placed yet. Start a chat with Twiggy Genie to place your first order!
          </div>
        ) : (
          orders.map((o) => {
            const stepIdx = STATUS_STEPS.indexOf(o.status as (typeof STATUS_STEPS)[number]);
            return (
              <div key={o.order_id} className="card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>{o.restaurant_name}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                      ID: <code>{o.order_id}</code> · {new Date(o.timestamps.placed_at).toLocaleString()}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className={`pill ${o.status === 'CANCELLED' ? 'danger' : o.status === 'DELIVERED' ? 'safe' : 'accent'}`}>
                      {o.status}
                    </span>
                    <strong>₹{o.total_inr}</strong>
                  </div>
                </div>

                <div style={{ fontSize: 13, marginTop: 10 }}>
                  {o.items.map((i) => `${i.quantity}× ${i.name}`).join(' · ')}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                  Deliver to: {o.address} · ETA {o.eta_minutes} min
                </div>

                {o.status !== 'CANCELLED' && (
                  <div className="stepper">
                    {STATUS_STEPS.map((st, idx) => (
                      <div key={st} className={`step-node ${idx < stepIdx ? 'done' : idx === stepIdx ? 'active' : ''}`}>
                        <div className="step-bar" />
                        <span>{st.replace(/_/g, ' ')}</span>
                      </div>
                    ))}
                  </div>
                )}

                {o.cancellable && (
                  <div style={{ marginTop: 14 }}>
                    <button
                      className="btn btn-danger btn-sm"
                      disabled={cancellingId === o.order_id}
                      onClick={() => void cancel(o.order_id)}
                    >
                      {cancellingId === o.order_id ? 'Cancelling…' : 'Cancel Order'}
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

function ProfileView({
  user,
  tokens,
  onUserUpdated,
  onTokensChanged
}: {
  user: UserProfile;
  tokens: ApiTokenInfo[];
  onUserUpdated: (u: UserProfile) => void;
  onTokensChanged: () => Promise<void>;
}) {
  const [name, setName] = useState(user.name);
  const [city, setCity] = useState(user.city);
  const [address, setAddress] = useState(user.address);
  const [diet, setDiet] = useState<DietType>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [budgetInr, setBudgetInr] = useState(user.budgetPaise ? String(Math.round(user.budgetPaise / 100)) : '');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [tokenName, setTokenName] = useState('MCP Client');
  const [newToken, setNewToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    setError(null);
    try {
      const res = await apiFetch<{ user: UserProfile }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          name,
          city,
          address,
          diet,
          allergens,
          budget_inr: budgetInr.trim() ? Number(budgetInr) : null
        })
      });
      onUserUpdated(res.user);
      setNotice('Preferences saved. Safety filters apply immediately.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save profile.');
    } finally {
      setSaving(false);
    }
  };

  const createToken = async () => {
    setError(null);
    try {
      const res = await apiFetch<{ token: { token: string } }>('/api/tokens', {
        method: 'POST',
        body: JSON.stringify({ name: tokenName.trim() || 'MCP Client' })
      });
      setNewToken(res.token.token);
      await onTokensChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create token.');
    }
  };

  const revokeToken = async (id: string) => {
    try {
      await apiFetch(`/api/tokens/${id}`, { method: 'DELETE' });
      await onTokensChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke token.');
    }
  };

  const mcpSnippet = JSON.stringify(
    {
      mcpServers: {
        'twiggy-genie': {
          url: getMcpEndpointUrl(),
          headers: {
            Authorization: `Bearer ${newToken ?? '<YOUR_BEARER_TOKEN>'}`
          }
        }
      }
    },
    null,
    2
  );

  return (
    <div className="page-scroll">
      <div className="page-inner">
        <div className="card">
          <h3 style={{ fontSize: 17, marginBottom: 14 }}>Dietary & Delivery Preferences</h3>
          {notice && <div className="alert alert-ok">{notice}</div>}
          {error && <div className="alert alert-error">{error}</div>}
          <form onSubmit={(e) => void saveProfile(e)}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div className="field">
                <label>Name</label>
                <input className="input" value={name} onChange={(e) => setName(e.target.value)} required />
              </div>
              <div className="field">
                <label>City</label>
                <select className="select" value={city} onChange={(e) => setCity(e.target.value)}>
                  {CITIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
            </div>
            <div className="field">
              <label>Delivery Address</label>
              <input className="input" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Street, landmark, apartment" />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div className="field">
                <label>Dietary Policy</label>
                <select className="select" value={diet} onChange={(e) => setDiet(e.target.value as DietType)}>
                  <option value="nonveg">Non-Veg</option>
                  <option value="egg">Eggetarian</option>
                  <option value="veg">Vegetarian</option>
                  <option value="jain">Jain</option>
                </select>
              </div>
              <div className="field">
                <label>Default Budget Cap (₹, optional)</label>
                <input className="input" type="number" min="50" value={budgetInr} onChange={(e) => setBudgetInr(e.target.value)} placeholder="e.g. 400" />
              </div>
            </div>
            <div className="field">
              <label>Blocked Allergens</label>
              <div className="chip-grid">
                {ALLERGEN_OPTIONS.map((a) => (
                  <button
                    type="button"
                    key={a}
                    className={`toggle-chip ${allergens.includes(a) ? 'selected' : ''}`}
                    onClick={() => toggleAllergen(a)}
                  >
                    {a}
                  </button>
                ))}
              </div>
            </div>
            <button className="btn btn-primary" type="submit" disabled={saving}>
              {saving ? 'Saving…' : 'Save Preferences'}
            </button>
          </form>
        </div>

        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <KeyRound size={17} />
            <h3 style={{ fontSize: 17 }}>MCP Bearer Tokens</h3>
          </div>
          <p style={{ color: 'var(--text-muted)', marginTop: 0, fontSize: 13 }}>
            Tokens are stored as SHA-256 hashes. Authenticate external MCP clients against <code>{getMcpEndpointUrl()}</code>.
          </p>

          <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
            <input
              className="input"
              style={{ maxWidth: 260 }}
              value={tokenName}
              onChange={(e) => setTokenName(e.target.value)}
              placeholder="Token label"
            />
            <button className="btn btn-primary" type="button" onClick={() => void createToken()}>
              Generate Token
            </button>
          </div>

          {newToken && (
            <div className="alert alert-ok">
              <div style={{ fontWeight: 700, marginBottom: 4 }}>Copy now — this token is shown only once:</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <code style={{ wordBreak: 'break-all' }}>{newToken}</code>
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    void navigator.clipboard.writeText(newToken);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  }}
                >
                  {copied ? <Check size={13} /> : <Copy size={13} />}
                </button>
              </div>
            </div>
          )}

          {tokens.length > 0 && (
            <div style={{ marginBottom: 16 }}>
              {tokens.map((t) => (
                <div
                  key={t.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '8px 0',
                    borderBottom: '1px solid var(--border)'
                  }}
                >
                  <div>
                    <strong>{t.name}</strong> <code style={{ fontSize: 12, color: 'var(--text-muted)' }}>{t.prefix}…</code>
                  </div>
                  {t.revokedAt ? (
                    <span className="pill danger">Revoked</span>
                  ) : (
                    <button className="btn btn-danger btn-sm" onClick={() => void revokeToken(t.id)}>
                      Revoke
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 6 }}>
            MCP Client Configuration
          </div>
          <div className="code-box">{mcpSnippet}</div>
        </div>
      </div>
    </div>
  );
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  start: () => void;
}
