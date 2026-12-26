import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Send,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  ShoppingBag,
  AlertTriangle,
  ShieldCheck,
  Clock,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  Sparkles,
  Trash2,
  Minus,
  Plus,
  X
} from 'lucide-react';
import {
  formatDietLabel,
  getOrderStreamUrl,
  type CartView,
  type OrderDTO,
  type OrderPreviewDTO,
  type ToolTrace,
  type UserProfile
} from '../api';
import { getDishVisual, SHOWCASE_DISHES } from '../utils/foodImages';
import { WeatherSuggestionCard } from './WeatherSuggestionCard';

const ORDER_STEPS = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolTraces: ToolTrace[];
  mode?: string;
  streaming?: boolean;
  pendingPreview?: OrderPreviewDTO | null;
  needsSecondConfirm?: boolean;
  placedOrder?: OrderDTO | null;
}

function LiveOrderStatusCard({
  initialOrder,
  onOrderUpdated,
  onGoToOrders
}: {
  initialOrder: OrderDTO;
  onOrderUpdated?: (order: OrderDTO) => void;
  onGoToOrders: () => void;
}) {
  const [order, setOrder] = useState<OrderDTO>(initialOrder);
  const [streamLive, setStreamLive] = useState(false);
  const onOrderUpdatedRef = useRef(onOrderUpdated);

  useEffect(() => {
    onOrderUpdatedRef.current = onOrderUpdated;
  }, [onOrderUpdated]);

  const isTerminal = order.status === 'DELIVERED' || order.status === 'CANCELLED';

  useEffect(() => {
    setOrder(initialOrder);
  }, [initialOrder.order_id, initialOrder.status]);

  useEffect(() => {
    if (isTerminal || typeof EventSource === 'undefined') {
      setStreamLive(false);
      return;
    }

    const es = new EventSource(getOrderStreamUrl(initialOrder.order_id), { withCredentials: true });
    es.onopen = () => setStreamLive(true);
    es.addEventListener('status', (evt) => {
      try {
        const updated = JSON.parse((evt as MessageEvent<string>).data) as OrderDTO;
        setOrder(updated);
        onOrderUpdatedRef.current?.(updated);
        if (updated.status === 'DELIVERED' || updated.status === 'CANCELLED') {
          setStreamLive(false);
          es.close();
        }
      } catch {
        // Ignore malformed SSE event
      }
    });
    es.onerror = () => {
      setStreamLive(false);
    };

    return () => {
      setStreamLive(false);
      es.close();
    };
  }, [initialOrder.order_id, isTerminal]);

  const currentIdx = ORDER_STEPS.indexOf(order.status as (typeof ORDER_STEPS)[number]);
  const isCancelled = order.status === 'CANCELLED';

  return (
    <div className="tg-placed-card">
      <div className="tg-placed-head">
        <div>
          <span className="tg-kicker green">
            {isCancelled ? 'Order Cancelled' : 'Order Confirmed'}
          </span>
          <h4 className="tg-mono">{order.order_id}</h4>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {streamLive && (
            <span className="tg-live-pill" aria-label="Live updates connected">
              <span className="tg-live-dot" /> LIVE
            </span>
          )}
          <span className={`tg-pill ${isCancelled ? 'tg-pill-red' : 'tg-pill-green'}`}>
            {order.status.replace(/_/g, ' ')}
          </span>
        </div>
      </div>
      <div className="tg-placed-meta">
        {order.restaurant_name} · ₹{order.total_inr} · ETA {order.eta_minutes} min
      </div>
      {!isCancelled && (
        <div className="tg-live-steps" aria-label="Live order progress">
          {ORDER_STEPS.map((step, idx) => (
            <div
              key={step}
              className={`tg-live-step ${idx < currentIdx ? 'done' : idx === currentIdx ? 'active' : ''}`}
              title={step.replace(/_/g, ' ')}
            />
          ))}
        </div>
      )}
      <button type="button" className="tg-btn tg-btn-secondary tg-btn-sm" onClick={onGoToOrders}>
        Track live order status
      </button>
    </div>
  );
}

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code key={idx} className="tg-inline-code">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function ToolTraceRow({ traces, autoOpen = false }: { traces: ToolTrace[]; autoOpen?: boolean }) {
  const [open, setOpen] = useState(autoOpen);
  if (traces.length === 0) return null;

  return (
    <div className="tg-trace-wrap">
      <button type="button" className="tg-trace-toggle" onClick={() => setOpen((v) => !v)}>
        <Sparkles size={12} />
        <span>
          {traces.length} tool call{traces.length === 1 ? '' : 's'}
        </span>
        {open ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
      </button>
      <AnimatePresence>
        {(open || autoOpen) && (
          <motion.div
            className="tg-trace-list"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
          >
            {traces.map((tr, i) => (
              <span key={i} className={`tg-trace-chip ${tr.ok ? '' : 'err'}`}>
                {tr.tool} · {tr.durationMs}ms{tr.ok ? '' : ' ✕'}
              </span>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function ChatView({
  user,
  cart,
  messages,
  input,
  sending,
  chatError,
  listening,
  speechOn,
  mobileCartOpen,
  onSetMobileCartOpen,
  onInputChange,
  onSendChat,
  onVoiceToggle,
  onToggleSpeech,
  onUpdateCartQty,
  onClearCart,
  onRequestPreview,
  onOrderUpdated,
  onGoToOrders
}: {
  user: UserProfile;
  cart: CartView | null;
  messages: ChatMessage[];
  input: string;
  sending: boolean;
  chatError: string | null;
  listening: boolean;
  speechOn: boolean;
  mobileCartOpen: boolean;
  onSetMobileCartOpen: (open: boolean) => void;
  onInputChange: (val: string) => void;
  onSendChat: (text: string, confirmOpts?: { previewId: string; highValueConfirm?: boolean }) => Promise<void>;
  onVoiceToggle: () => void;
  onToggleSpeech: () => void;
  onUpdateCartQty: (dishId: string, qty: number) => Promise<void>;
  onClearCart: () => Promise<void>;
  onRequestPreview: () => Promise<void>;
  onOrderUpdated?: (order: OrderDTO) => void;
  onGoToOrders: () => void;
}) {
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  useEffect(() => {
    if (!mobileCartOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onSetMobileCartOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileCartOpen, onSetMobileCartOpen]);

  const renderCartPanel = (inDrawer: boolean) => (
    <>
      <div className="tg-cart-head">
        <div>
          <h3>Your Cart</h3>
          {cart && cart.item_count > 0 && (
            <span className="tg-cart-sub">
              {cart.item_count} item{cart.item_count === 1 ? '' : 's'}
            </span>
          )}
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {cart && cart.item_count > 0 && (
            <button type="button" className="tg-btn tg-btn-ghost tg-btn-sm" onClick={() => void onClearCart()}>
              <Trash2 size={13} /> Clear
            </button>
          )}
          {inDrawer && (
            <button
              type="button"
              className="tg-icon-btn"
              onClick={() => onSetMobileCartOpen(false)}
              aria-label="Close cart"
            >
              <X size={16} />
            </button>
          )}
        </div>
      </div>

      {!cart || cart.items.length === 0 ? (
        <div className="tg-cart-empty">
          <div className="tg-cart-empty-orb">
            <ShoppingBag size={28} />
          </div>
          <h4>Your bag is light</h4>
          <p>Tell Genie what you feel like eating in {user.city} or pick a dish from Explore.</p>
        </div>
      ) : (
        <div className="tg-cart-card">
          <div className="tg-cart-rest">
            <div>
              <strong>{cart.restaurant?.name}</strong>
              <span>
                {cart.restaurant?.cuisine} · <Clock size={11} /> ~{cart.eta_minutes} min
              </span>
            </div>
            <span className="tg-pill tg-pill-green">
              <ShieldCheck size={11} /> Safe
            </span>
          </div>

          <div className="tg-cart-items">
            <AnimatePresence initial={false}>
              {cart.items.map((item) => {
                const vis = getDishVisual(item.name, cart.restaurant?.cuisine);
                return (
                  <motion.div
                    key={item.dish_id}
                    className="tg-cart-item"
                    layout
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, height: 0 }}
                  >
                    <img src={vis.src} alt={vis.alt} className="tg-cart-thumb" />
                    <div className="tg-cart-item-body">
                      <div className="tg-cart-item-name">{item.name}</div>
                      <div className="tg-cart-item-unit">₹{item.unit_price_inr} each</div>
                    </div>
                    <div className="tg-cart-item-right">
                      <div className="tg-qty-pill">
                        <button
                          type="button"
                          onClick={() => void onUpdateCartQty(item.dish_id, item.quantity - 1)}
                          aria-label={`Decrease ${item.name}`}
                        >
                          <Minus size={12} />
                        </button>
                        <span>{item.quantity}</span>
                        <button
                          type="button"
                          onClick={() => void onUpdateCartQty(item.dish_id, item.quantity + 1)}
                          aria-label={`Increase ${item.name}`}
                        >
                          <Plus size={12} />
                        </button>
                      </div>
                      <strong>₹{item.line_total_inr}</strong>
                    </div>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>

          <div className="tg-cart-summary">
            <div className="tg-sum-row">
              <span>Subtotal</span>
              <span>₹{cart.total_inr}</span>
            </div>
            <div className="tg-sum-row total">
              <span>Total Payable</span>
              <span>₹{cart.total_inr}</span>
            </div>
          </div>

          <button
            type="button"
            className="tg-btn tg-btn-primary tg-btn-full"
            disabled={sending}
            onClick={() => {
              onSetMobileCartOpen(false);
              void onRequestPreview();
            }}
          >
            Preview Order · ₹{cart.total_inr}
          </button>
        </div>
      )}
    </>
  );

  return (
    <div className="tg-chat-layout">
      <section className="tg-chat-pane">
        <div className="tg-messages-scroll">
          {messages.length === 0 ? (
            <div className="tg-chat-welcome">
              <div className="tg-eyebrow">
                <Sparkles size={13} /> Guarded by {formatDietLabel(user.diet)}
                {user.allergens.length > 0 ? ` · No ${user.allergens.join(', ')}` : ''}
              </div>
              <h1>What can I order for you today, {user.name.split(' ')[0]}?</h1>
              <p>
                Search naturally, set a budget or spice level, or use the mic. Nothing is ordered until you approve the preview.
              </p>

              <WeatherSuggestionCard city={user.city} onPickPrompt={(p) => void onSendChat(p)} />

              <div className="tg-starter-grid">
                {SHOWCASE_DISHES.slice(0, 4).map((d) => (
                  <button
                    key={d.name}
                    type="button"
                    className="tg-starter-card"
                    onClick={() => void onSendChat(d.prompt)}
                  >
                    <img src={d.image.src} alt={d.image.alt} />
                    <div>
                      <strong>{d.name}</strong>
                      <span>{d.prompt}</span>
                    </div>
                  </button>
                ))}
              </div>

              <div className="tg-quick-row">
                {[
                  'Order something spicy under 300',
                  'Get me a light jain lunch',
                  'A vegetarian dinner without dairy under 350',
                  'Something nice'
                ].map((p) => (
                  <button key={p} type="button" className="tg-quick-chip" onClick={() => void onSendChat(p)}>
                    {p}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((m) => (
              <motion.div
                key={m.id}
                className={`tg-msg-row ${m.role}`}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              >
                <div className="tg-msg-bubble">
                  {m.content ? renderInlineMarkdown(m.content) : null}
                  {m.streaming && <span className="tg-stream-cursor" aria-hidden="true" />}
                </div>

                {m.toolTraces.length > 0 && (
                  <ToolTraceRow traces={m.toolTraces} autoOpen={Boolean(m.streaming)} />
                )}

                {m.pendingPreview && (
                  <div className={`tg-preview-card ${m.pendingPreview.requires_second_confirm ? 'high-value' : ''}`}>
                    <div className="tg-preview-head">
                      <div>
                        <span className="tg-kicker">Order Preview</span>
                        <h4>{m.pendingPreview.restaurant_name}</h4>
                      </div>
                      <span className="tg-pill">
                        <Clock size={12} /> {m.pendingPreview.eta_minutes} min
                      </span>
                    </div>

                    {m.pendingPreview.requires_second_confirm && (
                      <div className="tg-hv-warning">
                        <AlertTriangle size={15} />
                        <span>
                          Total exceeds ₹{m.pendingPreview.high_value_threshold_inr} — separate second confirmation required.
                        </span>
                      </div>
                    )}

                    <div className="tg-preview-items">
                      {m.pendingPreview.items.map((it) => {
                        const vis = getDishVisual(it.name);
                        return (
                          <div key={it.dish_id} className="tg-preview-item">
                            <img src={vis.src} alt={vis.alt} />
                            <span className="tg-preview-item-name">
                              {it.quantity}× {it.name}
                            </span>
                            <strong>₹{it.line_total_inr}</strong>
                          </div>
                        );
                      })}
                    </div>

                    <div className="tg-preview-total">
                      <span>Total Payable</span>
                      <strong>₹{m.pendingPreview.total_inr}</strong>
                    </div>
                    <div className="tg-preview-addr">Deliver to: {m.pendingPreview.address}</div>

                    <div className="tg-preview-actions">
                      <button
                        type="button"
                        className="tg-btn tg-btn-primary"
                        disabled={sending}
                        onClick={() =>
                          void onSendChat(
                            m.needsSecondConfirm ? 'Yes, confirm high-value order' : 'Yes, confirm order',
                            {
                              previewId: m.pendingPreview!.preview_id,
                              highValueConfirm: Boolean(m.needsSecondConfirm)
                            }
                          )
                        }
                      >
                        <CheckCircle2 size={15} />
                        {m.needsSecondConfirm ? 'Confirm High-Value (2nd Confirm)' : 'Confirm & Place Order'}
                      </button>
                      <button
                        type="button"
                        className="tg-btn tg-btn-secondary"
                        disabled={sending}
                        onClick={() => void onSendChat('No, cancel')}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {m.placedOrder && (
                  <LiveOrderStatusCard
                    initialOrder={m.placedOrder}
                    onOrderUpdated={onOrderUpdated}
                    onGoToOrders={onGoToOrders}
                  />
                )}
              </motion.div>
            ))
          )}

          {sending && !messages.some((m) => m.streaming) && (
            <div className="tg-msg-row assistant">
              <div className="tg-typing-bubble">
                <span className="tg-typing-dot" />
                <span className="tg-typing-dot" />
                <span className="tg-typing-dot" />
                <span className="tg-typing-label">Checking safe menus and prices…</span>
              </div>
            </div>
          )}
          <div ref={endRef} />
        </div>

        <div className="tg-composer">
          {chatError && (
            <div className="tg-alert tg-alert-error" role="alert">
              <AlertTriangle size={15} />
              <span>{chatError}</span>
            </div>
          )}
          <form
            className="tg-composer-bar"
            onSubmit={(e) => {
              e.preventDefault();
              void onSendChat(input);
            }}
          >
            <button
              type="button"
              className={`tg-icon-btn ${listening ? 'active-danger' : ''}`}
              title="Voice input (en-IN)"
              aria-label="Voice input"
              onClick={onVoiceToggle}
            >
              {listening ? <MicOff size={17} /> : <Mic size={17} />}
            </button>
            <button
              type="button"
              className={`tg-icon-btn ${speechOn ? 'active-green' : ''}`}
              title={speechOn ? 'Mute speech output' : 'Read Genie replies aloud'}
              aria-label={speechOn ? 'Mute speech output' : 'Enable speech output'}
              aria-pressed={speechOn}
              onClick={onToggleSpeech}
            >
              {speechOn ? <Volume2 size={17} /> : <VolumeX size={17} />}
            </button>
            <input
              className="tg-composer-input"
              value={input}
              onChange={(e) => onInputChange(e.target.value)}
              placeholder="Ask for a meal (e.g. 'spicy veg under 300, no peanuts')…"
              disabled={sending}
            />
            <button className="tg-btn tg-btn-primary tg-send-btn" type="submit" disabled={sending || !input.trim()}>
              <Send size={15} /> <span>Send</span>
            </button>
          </form>
        </div>
      </section>

      {/* Desktop Cart Sidebar */}
      <aside className="tg-cart-pane">{renderCartPanel(false)}</aside>

      {/* Slide-Over Cart Drawer (desktop & mobile) */}
      <AnimatePresence>
        {mobileCartOpen && (
          <motion.div
            className="tg-drawer-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => onSetMobileCartOpen(false)}
          >
            <motion.aside
              className="tg-drawer tg-cart-drawer"
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', stiffness: 360, damping: 34 }}
              onClick={(e) => e.stopPropagation()}
            >
              {renderCartPanel(true)}
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
