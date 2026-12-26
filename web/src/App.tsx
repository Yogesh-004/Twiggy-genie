import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MotionConfig, AnimatePresence, motion } from 'framer-motion';
import {
  MessageSquare,
  Compass,
  Package,
  User as UserIcon,
  ShoppingBag,
  ShieldCheck,
  LogOut,
  Plus,
  Home
} from 'lucide-react';
import {
  apiFetch,
  formatDietLabel,
  refreshCsrfToken,
  setCsrfToken,
  setSessionExpiredHandler,
  streamChat,
  SERVER_WAKING_MESSAGE,
  type ApiTokenInfo,
  type CartView,
  type OrderDTO,
  type ToolTrace,
  type UserProfile
} from './api';
import { BrandLogo } from './components/BrandLogo';
import { LandingPage } from './components/LandingPage';
import { AuthScreen } from './components/AuthScreen';
import { ExploreView } from './components/ExploreView';
import { ChatView, type ChatMessage } from './components/ChatView';
import { OrdersView } from './components/OrdersView';
import { ProfileMcpView } from './components/ProfileMcpView';
import { ToastStack, type ToastItem } from './components/Toast';

type AppView = 'chat' | 'explore' | 'orders' | 'profile';
type PublicRoute = 'landing' | 'login' | 'signup';

export function App() {
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [publicRoute, setPublicRoute] = useState<PublicRoute>('landing');
  const [showLandingWhenAuthed, setShowLandingWhenAuthed] = useState(false);
  const [view, setView] = useState<AppView>('chat');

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
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [pendingPrompt, setPendingPrompt] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  // Preserve exact idempotency-key-per-preview safety invariant
  const confirmKeysRef = useRef<Map<string, string>>(new Map());
  const getConfirmKey = (previewId: string): string => {
    const existing = confirmKeysRef.current.get(previewId);
    if (existing) return existing;
    const key = crypto.randomUUID();
    confirmKeysRef.current.set(previewId, key);
    return key;
  };

  const notify = useCallback((tone: ToastItem['tone'], message: string) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, tone, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const loadCart = useCallback(async () => {
    try {
      const res = await apiFetch<{ cart: CartView }>('/api/cart');
      setCart(res.cart);
    } catch {
      // Silent background load
    }
  }, []);

  const loadOrders = useCallback(async () => {
    try {
      const res = await apiFetch<{ orders: OrderDTO[] }>('/api/orders');
      setOrders(res.orders);
    } catch {
      // Silent background load
    }
  }, []);

  const loadTokens = useCallback(async () => {
    try {
      const res = await apiFetch<{ tokens: ApiTokenInfo[] }>('/api/tokens');
      setTokens(res.tokens);
    } catch {
      // Silent background load
    }
  }, []);

  const handleOrderUpdated = useCallback((updated: OrderDTO) => {
    setOrders((prev) =>
      prev.some((o) => o.order_id === updated.order_id)
        ? prev.map((o) => (o.order_id === updated.order_id ? updated : o))
        : [updated, ...prev]
    );
  }, []);

  useEffect(() => {
    setSessionExpiredHandler(() => {
      setUser(null);
      setCart(null);
      setOrders([]);
      setTokens([]);
      setPublicRoute('login');
      notify('error', 'Your session has expired. Please sign in again.');
    });
    return () => setSessionExpiredHandler(null);
  }, [notify]);

  // Keep CSRF token synchronized when user returns to an open tab
  useEffect(() => {
    if (!user) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void refreshCsrfToken();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [user]);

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

  // Preserve optional speech synthesis output (reads newest assistant reply aloud)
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
    setShowLandingWhenAuthed(false);
    setMessages([]);
    setConversationId(undefined);
    await Promise.all([loadCart(), loadOrders(), loadTokens()]);
    if (pendingPrompt) {
      setInput(pendingPrompt);
      setPendingPrompt(null);
      setView('chat');
    }
    notify('success', `Welcome, ${nextUser.name.split(' ')[0]}!`);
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
    setShowLandingWhenAuthed(false);
    setPublicRoute('landing');
    notify('info', 'Signed out safely.');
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
    const streamMsgId = `stream_${Date.now()}`;
    setMessages((prev) => [...prev, tempUserMsg]);
    if (!confirmOpts) setInput('');

    let streamAttached = false;
    const ensureStreamBubble = () => {
      if (streamAttached) return;
      streamAttached = true;
      setMessages((prev) => [
        ...prev,
        {
          id: streamMsgId,
          role: 'assistant',
          content: '',
          toolTraces: [],
          streaming: true
        }
      ]);
    };

    try {
      const idempotencyKey = confirmOpts ? getConfirmKey(confirmOpts.previewId) : undefined;
      const res = await streamChat(
        {
          message: trimmed,
          conversation_id: conversationId,
          confirm_preview_id: confirmOpts?.previewId,
          high_value_confirm: confirmOpts?.highValueConfirm,
          idempotency_key: idempotencyKey
        },
        {
          onTrace: (trace: ToolTrace) => {
            ensureStreamBubble();
            setMessages((prev) =>
              prev.map((m) =>
                m.id === streamMsgId ? { ...m, toolTraces: [...m.toolTraces, trace] } : m
              )
            );
          },
          onDelta: (chunk: string) => {
            ensureStreamBubble();
            setMessages((prev) =>
              prev.map((m) => (m.id === streamMsgId ? { ...m, content: m.content + chunk } : m))
            );
          }
        }
      );

      setConversationId(res.conversation_id);
      setCart(res.cart);

      const finalMsg: ChatMessage = {
        id: res.message_id,
        role: 'assistant',
        content: res.reply,
        toolTraces: res.tool_traces ?? [],
        mode: res.mode,
        streaming: false,
        pendingPreview: res.pending_preview,
        needsSecondConfirm: res.needs_second_confirmation,
        placedOrder: res.placed_order
      };

      setMessages((prev) =>
        streamAttached
          ? prev.map((m) => (m.id === streamMsgId ? finalMsg : m))
          : [...prev, finalMsg]
      );

      if (res.placed_order) {
        if (confirmOpts) confirmKeysRef.current.delete(confirmOpts.previewId);
        void loadOrders();
        notify('success', `Order ${res.placed_order.order_id} placed!`);
      }
    } catch (err) {
      if (streamAttached) {
        setMessages((prev) => prev.filter((m) => m.id !== streamMsgId));
      }
      if (confirmOpts && err instanceof Error && err.message === SERVER_WAKING_MESSAGE) {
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
      (
        window as unknown as {
          SpeechRecognition?: new () => SpeechRecognitionInstance;
          webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
        }
      ).SpeechRecognition ||
      (
        window as unknown as {
          webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
        }
      ).webkitSpeechRecognition;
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
      const msg = err instanceof Error ? err.message : 'Could not update cart.';
      setChatError(msg);
      notify('error', msg);
    }
  };

  const clearCart = async () => {
    try {
      const res = await apiFetch<{ cart: CartView }>('/api/cart', { method: 'DELETE' });
      setCart(res.cart);
      notify('info', 'Cart cleared.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not clear cart.';
      setChatError(msg);
      notify('error', msg);
    }
  };

  const startFromLanding = (prefillPrompt?: string) => {
    if (prefillPrompt) {
      if (user) {
        setShowLandingWhenAuthed(false);
        setView('chat');
        setInput(prefillPrompt);
        return;
      }
      setPendingPrompt(prefillPrompt);
    }
    if (user) {
      setShowLandingWhenAuthed(false);
      setView('chat');
    } else {
      setPublicRoute('signup');
    }
  };

  const exploreFromLanding = () => {
    if (user) {
      setShowLandingWhenAuthed(false);
      setView('explore');
    } else {
      setPublicRoute('login');
    }
  };

  let body: React.ReactNode;

  if (booting) {
    body = (
      <div className="tg-boot-screen">
        <BrandLogo />
        <div className="tg-boot-bar">
          <span />
        </div>
      </div>
    );
  } else if (!user) {
    if (publicRoute === 'landing') {
      body = (
        <LandingPage
          onStartOrdering={startFromLanding}
          onExploreRestaurants={exploreFromLanding}
          onSignIn={() => setPublicRoute('login')}
        />
      );
    } else {
      body = (
        <AuthScreen
          initialMode={publicRoute === 'signup' ? 'signup' : 'login'}
          onSuccess={handleAuthSuccess}
          onBack={() => setPublicRoute('landing')}
        />
      );
    }
  } else if (showLandingWhenAuthed) {
    body = (
      <LandingPage
        isAuthenticated
        onOpenApp={() => setShowLandingWhenAuthed(false)}
        onStartOrdering={startFromLanding}
        onExploreRestaurants={exploreFromLanding}
        onSignIn={() => setShowLandingWhenAuthed(false)}
      />
    );
  } else {
    const navItems: Array<{ key: AppView; label: string; icon: React.ReactNode; badge?: number }> = [
      { key: 'chat', label: 'Genie Chat', icon: <MessageSquare size={17} /> },
      { key: 'explore', label: 'Explore', icon: <Compass size={17} /> },
      { key: 'orders', label: 'Orders', icon: <Package size={17} />, badge: orders.length || undefined },
      { key: 'profile', label: 'Profile & MCP', icon: <UserIcon size={17} /> }
    ];

    body = (
      <div className="tg-app-shell">
        <aside className="tg-sidebar">
          <BrandLogo onClick={() => setShowLandingWhenAuthed(true)} />

          <button
            type="button"
            className="tg-btn tg-btn-secondary tg-btn-full"
            onClick={() => {
              setView('chat');
              setMessages([]);
              setConversationId(undefined);
              setChatError(null);
            }}
          >
            <Plus size={15} /> New order chat
          </button>

          <nav className="tg-side-nav" aria-label="App navigation">
            {navItems.map((item) => (
              <button
                key={item.key}
                type="button"
                className={`tg-nav-item ${view === item.key ? 'active' : ''}`}
                onClick={() => {
                  setView(item.key);
                  if (item.key === 'orders') void loadOrders();
                  if (item.key === 'profile') void loadTokens();
                }}
              >
                {view === item.key && (
                  <motion.span
                    layoutId="tg-nav-pill"
                    className="tg-nav-bg"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  />
                )}
                <span className="tg-nav-content">
                  {item.icon}
                  <span>{item.label}</span>
                  {item.badge !== undefined && <span className="tg-nav-badge">{item.badge}</span>}
                </span>
              </button>
            ))}
            <button
              type="button"
              className="tg-nav-item"
              onClick={() => setShowLandingWhenAuthed(true)}
            >
              <span className="tg-nav-content">
                <Home size={17} />
                <span>Home showcase</span>
              </span>
            </button>
          </nav>

          <div className="tg-safety-card">
            <div className="tg-safety-label">Active Safety Guard</div>
            <div className="tg-safety-name">{user.name}</div>
            <div className="tg-safety-city">{user.city}</div>
            <div className="tg-pill-row">
              <span className="tg-pill tg-pill-green">
                <ShieldCheck size={11} /> {formatDietLabel(user.diet)}
              </span>
              {user.allergens.map((a) => (
                <span key={a} className="tg-pill tg-pill-red">
                  No {a.replace('_', ' ')}
                </span>
              ))}
              {user.budgetPaise ? (
                <span className="tg-pill tg-pill-amber">≤ ₹{Math.round(user.budgetPaise / 100)}</span>
              ) : null}
            </div>
            <button
              type="button"
              className="tg-btn tg-btn-secondary tg-btn-sm tg-btn-full"
              style={{ marginTop: 12 }}
              onClick={() => void handleLogout()}
            >
              <LogOut size={13} /> Sign out
            </button>
          </div>
        </aside>

        <main className="tg-main">
          <header className="tg-topbar">
            <div className="tg-topbar-left">
              <div className="tg-mobile-logo">
                <BrandLogo compact onClick={() => setShowLandingWhenAuthed(true)} />
              </div>
              <h2 className="tg-topbar-title">
                {view === 'chat'
                  ? 'Genie Concierge'
                  : view === 'explore'
                    ? `Explore · ${user.city}`
                    : view === 'orders'
                      ? 'Orders & Live Tracking'
                      : 'Profile & MCP Integration'}
              </h2>
            </div>
            <div className="tg-topbar-right">
              <span className="tg-pill tg-pill-green tg-hide-xs">
                <ShieldCheck size={12} /> Server-verified
              </span>
              <button
                type="button"
                className="tg-cart-trigger"
                onClick={() => {
                  if (view !== 'chat') setView('chat');
                  setMobileCartOpen(true);
                }}
              >
                <ShoppingBag size={14} />
                <span>{cart?.item_count ?? 0}</span>
              </button>
            </div>
          </header>

          <div className="tg-view-host">
            <AnimatePresence mode="wait">
              <motion.div
                key={view}
                className="tg-view-frame"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
              >
                {view === 'chat' && (
                  <ChatView
                    user={user}
                    cart={cart}
                    messages={messages}
                    input={input}
                    sending={sending}
                    chatError={chatError}
                    listening={listening}
                    speechOn={speechOn}
                    mobileCartOpen={mobileCartOpen}
                    onSetMobileCartOpen={setMobileCartOpen}
                    onInputChange={setInput}
                    onSendChat={sendChat}
                    onVoiceToggle={handleVoiceToggle}
                    onToggleSpeech={toggleSpeech}
                    onUpdateCartQty={updateCartQty}
                    onClearCart={clearCart}
                    onRequestPreview={() => sendChat('preview my order')}
                    onOrderUpdated={handleOrderUpdated}
                    onGoToOrders={() => {
                      setView('orders');
                      void loadOrders();
                    }}
                  />
                )}
                {view === 'explore' && (
                  <ExploreView
                    user={user}
                    onCartUpdated={(c) => setCart(c)}
                    onNotify={notify}
                  />
                )}
                {view === 'orders' && (
                  <OrdersView orders={orders} onRefresh={loadOrders} onNotify={notify} />
                )}
                {view === 'profile' && (
                  <ProfileMcpView
                    user={user}
                    tokens={tokens}
                    onUserUpdated={(u) => setUser(u)}
                    onTokensChanged={loadTokens}
                    onNotify={notify}
                    onLogout={handleLogout}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        </main>

        {/* Mobile Bottom Navigation */}
        <nav className="tg-bottom-nav" aria-label="Mobile navigation">
          {navItems.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`tg-bnav-btn ${view === item.key ? 'active' : ''}`}
              onClick={() => {
                setView(item.key);
                if (item.key === 'orders') void loadOrders();
                if (item.key === 'profile') void loadTokens();
              }}
            >
              {item.icon}
              <span>{item.key === 'profile' ? 'Profile' : item.label.replace('Genie ', '')}</span>
            </button>
          ))}
        </nav>
      </div>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      {body}
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </MotionConfig>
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
