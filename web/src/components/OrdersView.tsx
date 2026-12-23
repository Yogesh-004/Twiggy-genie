import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { RefreshCw, Package, Clock, MapPin, Check, AlertCircle } from 'lucide-react';
import { apiFetch, type OrderDTO } from '../api';
import { getDishVisual } from '../utils/foodImages';

const STATUS_STEPS = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;

export function OrdersView({
  orders,
  onRefresh,
  onNotify
}: {
  orders: OrderDTO[];
  onRefresh: () => Promise<void>;
  onNotify: (tone: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = async () => {
    setRefreshing(true);
    await onRefresh();
    setRefreshing(false);
  };

  const cancel = async (orderId: string) => {
    setError(null);
    setCancellingId(orderId);
    try {
      await apiFetch(`/api/orders/${orderId}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Cancelled from tracking screen' })
      });
      await onRefresh();
      onNotify('info', `Order ${orderId} has been cancelled.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to cancel order.';
      setError(msg);
      onNotify('error', msg);
    } finally {
      setCancellingId(null);
    }
  };

  return (
    <div className="tg-page-scroll">
      <div className="tg-page-inner">
        <div className="tg-page-head">
          <div>
            <span className="tg-kicker">Order Lifecycle</span>
            <h2 className="tg-page-title">Your Orders &amp; Live Tracking</h2>
          </div>
          <button type="button" className="tg-btn tg-btn-secondary tg-btn-sm" onClick={() => void handleRefresh()}>
            <RefreshCw size={14} className={refreshing ? 'tg-spin' : ''} /> Refresh
          </button>
        </div>

        {error && (
          <div className="tg-alert tg-alert-error">
            <AlertCircle size={15} /> {error}
          </div>
        )}

        {orders.length === 0 ? (
          <div className="tg-empty-state">
            <Package size={32} />
            <h3>No orders yet</h3>
            <p>Start a conversation with Twiggy Genie to discover safe dishes and place your first order.</p>
          </div>
        ) : (
          <div className="tg-orders-list">
            {orders.map((o, i) => {
              const stepIdx = STATUS_STEPS.indexOf(o.status as (typeof STATUS_STEPS)[number]);
              const firstImg = getDishVisual(o.items[0]?.name ?? '');
              return (
                <motion.article
                  key={o.order_id}
                  className="tg-order-card"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.25, delay: i * 0.03 }}
                >
                  <div className="tg-order-top">
                    <img src={firstImg.src} alt={firstImg.alt} className="tg-order-thumb" loading="lazy" />
                    <div className="tg-order-main">
                      <div className="tg-order-title-row">
                        <h3>{o.restaurant_name}</h3>
                        <span
                          className={`tg-pill ${
                            o.status === 'CANCELLED'
                              ? 'tg-pill-red'
                              : o.status === 'DELIVERED'
                                ? 'tg-pill-green'
                                : 'tg-pill-orange'
                          }`}
                        >
                          {o.status.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <div className="tg-order-id-line">
                        <code>{o.order_id}</code> · {new Date(o.timestamps.placed_at).toLocaleString()}
                      </div>
                      <div className="tg-order-items-text">
                        {o.items.map((it) => `${it.quantity}× ${it.name}`).join(' · ')}
                      </div>
                      <div className="tg-order-meta">
                        <span><MapPin size={12} /> {o.address}</span>
                        <span><Clock size={12} /> ETA {o.eta_minutes} min</span>
                        <strong>₹{o.total_inr}</strong>
                      </div>
                    </div>
                  </div>

                  {o.status !== 'CANCELLED' && (
                    <div className="tg-timeline" aria-label="Order progress">
                      {STATUS_STEPS.map((st, idx) => {
                        const done = idx < stepIdx;
                        const active = idx === stepIdx;
                        return (
                          <div key={st} className={`tg-tl-step ${done ? 'done' : active ? 'active' : ''}`}>
                            <div className="tg-tl-track">
                              <span className="tg-tl-dot">{done ? <Check size={10} /> : null}</span>
                            </div>
                            <span className="tg-tl-label">{st.replace(/_/g, ' ')}</span>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {o.cancel_reason && (
                    <div className="tg-cancel-note">Reason: {o.cancel_reason}</div>
                  )}

                  {o.cancellable && (
                    <div className="tg-order-actions">
                      <button
                        type="button"
                        className="tg-btn tg-btn-danger tg-btn-sm"
                        disabled={cancellingId === o.order_id}
                        onClick={() => void cancel(o.order_id)}
                      >
                        {cancellingId === o.order_id ? 'Cancelling…' : 'Cancel Order'}
                      </button>
                    </div>
                  )}
                </motion.article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
