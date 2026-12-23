import React, { useCallback, useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Search,
  Star,
  Clock,
  Flame,
  Plus,
  X,
  ShieldCheck,
  AlertCircle,
  Utensils
} from 'lucide-react';
import { apiFetch, formatDietLabel, type CartView, type UserProfile } from '../api';
import { getCuisineVisual, getDishVisual } from '../utils/foodImages';

interface RestaurantCardData {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  eta_minutes: number;
  distance_km: number;
  matching_dish_count: number;
}

interface MenuDish {
  id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price_inr: number;
  prep_minutes: number;
  rating: number;
  safe_for_user: boolean;
}

const CUISINES = ['All', 'South Indian', 'North Indian', 'Biryani', 'Chinese', 'Street Food', 'Healthy', 'Desserts', 'Seafood'];

export function ExploreView({
  user,
  onCartUpdated,
  onNotify
}: {
  user: UserProfile;
  onCartUpdated: (cart: CartView) => void;
  onNotify: (tone: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [cuisine, setCuisine] = useState('All');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [restaurants, setRestaurants] = useState<RestaurantCardData[]>([]);

  const [selectedRest, setSelectedRest] = useState<RestaurantCardData | null>(null);
  const [menuLoading, setMenuLoading] = useState(false);
  const [menuDishes, setMenuDishes] = useState<MenuDish[]>([]);
  const [filteredOutCount, setFilteredOutCount] = useState(0);
  const [addingDishId, setAddingDishId] = useState<string | null>(null);

  const loadRestaurants = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ city: user.city, limit: '24' });
      if (query.trim()) params.set('q', query.trim());
      if (cuisine !== 'All') params.set('cuisine', cuisine);
      const res = await apiFetch<{ restaurants: RestaurantCardData[] }>(`/api/restaurants?${params.toString()}`);
      setRestaurants(res.restaurants ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load restaurants.');
    } finally {
      setLoading(false);
    }
  }, [user.city, query, cuisine]);

  useEffect(() => {
    const t = setTimeout(() => void loadRestaurants(), 180);
    return () => clearTimeout(t);
  }, [loadRestaurants]);

  const openMenu = async (rest: RestaurantCardData) => {
    setSelectedRest(rest);
    setMenuLoading(true);
    setMenuDishes([]);
    try {
      const res = await apiFetch<{ dishes: MenuDish[]; filtered_out_count: number }>(
        `/api/restaurants/${rest.id}/menu`
      );
      setMenuDishes(res.dishes ?? []);
      setFilteredOutCount(res.filtered_out_count ?? 0);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Could not load menu.');
    } finally {
      setMenuLoading(false);
    }
  };

  const addToCart = async (dish: MenuDish) => {
    setAddingDishId(dish.id);
    try {
      const res = await apiFetch<{ cart: CartView }>('/api/cart/items', {
        method: 'POST',
        body: JSON.stringify({ dish_id: dish.id, quantity: 1 })
      });
      onCartUpdated(res.cart);
      onNotify('success', `Added ${dish.name} to your cart.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Could not add item to cart.');
    } finally {
      setAddingDishId(null);
    }
  };

  return (
    <div className="tg-page-scroll">
      <div className="tg-page-wide">
        <div className="tg-explore-header">
          <div>
            <span className="tg-kicker">Live Catalog · {user.city}</span>
            <h2 className="tg-page-title">Restaurants filtered for your safety profile</h2>
          </div>
          <div className="tg-search-bar">
            <Search size={16} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search restaurant or dish name…"
              aria-label="Search restaurants"
            />
          </div>
        </div>

        <div className="tg-cuisine-strip" role="group" aria-label="Filter by cuisine">
          {CUISINES.map((c) => (
            <button
              key={c}
              type="button"
              className={`tg-chip-filter ${cuisine === c ? 'active' : ''}`}
              onClick={() => setCuisine(c)}
            >
              {c}
            </button>
          ))}
        </div>

        {error && (
          <div className="tg-alert tg-alert-error">
            <AlertCircle size={15} /> {error}
          </div>
        )}

        {loading ? (
          <div className="tg-rest-grid">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="tg-skeleton-card" />
            ))}
          </div>
        ) : restaurants.length === 0 ? (
          <div className="tg-empty-state">
            <Utensils size={28} />
            <h3>No safe matches in {user.city}</h3>
            <p>
              Try another cuisine or search term. Your {formatDietLabel(user.diet)} diet
              {user.allergens.length > 0 ? ` and ${user.allergens.join(', ')} exclusions` : ''} stay enforced.
            </p>
          </div>
        ) : (
          <div className="tg-rest-grid">
            {restaurants.map((r) => {
              const vis = getCuisineVisual(r.cuisine);
              return (
                <motion.button
                  key={r.id}
                  type="button"
                  className="tg-rest-card"
                  onClick={() => void openMenu(r)}
                  whileHover={{ y: -3 }}
                  transition={{ duration: 0.18 }}
                >
                  <div className="tg-rest-media">
                    <img src={vis.src} alt={vis.alt} loading="lazy" />
                    <span className="tg-rest-eta">
                      <Clock size={12} /> {r.eta_minutes} min
                    </span>
                  </div>
                  <div className="tg-rest-body">
                    <div className="tg-rest-row">
                      <strong>{r.name}</strong>
                      <span className="tg-rating">
                        <Star size={12} fill="currentColor" /> {r.rating.toFixed(1)}
                      </span>
                    </div>
                    <div className="tg-rest-meta">
                      {r.cuisine} · {'₹'.repeat(r.price_band)} · {r.matching_dish_count} safe dishes
                    </div>
                    <div className="tg-rest-desc">
                      {r.distance_km.toFixed(1)} km away · Open {r.open_hours}
                    </div>
                  </div>
                </motion.button>
              );
            })}
          </div>
        )}
      </div>

      {/* Menu Slide-Over Drawer */}
      <AnimatePresence>
        {selectedRest && (
          <motion.div
            className="tg-drawer-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setSelectedRest(null)}
          >
            <motion.aside
              className="tg-drawer"
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', stiffness: 360, damping: 34 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="tg-drawer-head">
                <div>
                  <div className="tg-kicker">{selectedRest.cuisine} · {selectedRest.id}</div>
                  <h3>{selectedRest.name}</h3>
                  <div className="tg-drawer-sub">
                    <Star size={12} fill="currentColor" /> {selectedRest.rating.toFixed(1)} ·{' '}
                    <Clock size={12} /> {selectedRest.eta_minutes} min · {selectedRest.open_hours}
                  </div>
                </div>
                <button
                  type="button"
                  className="tg-icon-btn"
                  onClick={() => setSelectedRest(null)}
                  aria-label="Close menu"
                >
                  <X size={18} />
                </button>
              </div>

              {filteredOutCount > 0 && (
                <div className="tg-safe-banner">
                  <ShieldCheck size={15} />
                  <span>
                    {filteredOutCount} dish{filteredOutCount === 1 ? '' : 'es'} hidden automatically to respect your{' '}
                    <strong>{formatDietLabel(user.diet)}</strong> diet and allergen rules.
                  </span>
                </div>
              )}

              <div className="tg-drawer-body">
                {menuLoading ? (
                  <div className="tg-muted-center">Loading safe menu…</div>
                ) : menuDishes.length === 0 ? (
                  <div className="tg-muted-center">No compatible dishes at this restaurant.</div>
                ) : (
                  (() => {
                    const nameCounts = new Map<string, number>();
                    for (const dish of menuDishes) {
                      const key = dish.name.trim().toLowerCase();
                      nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
                    }
                    const seenIndex = new Map<string, number>();

                    return menuDishes.map((d) => {
                      const img = getDishVisual(d.name, selectedRest.cuisine);
                      const nameKey = d.name.trim().toLowerCase();
                      const totalSameName = nameCounts.get(nameKey) ?? 1;
                      const variantNum = (seenIndex.get(nameKey) ?? 0) + 1;
                      seenIndex.set(nameKey, variantNum);
                      const isVariant = totalSameName > 1;

                      return (
                        <div key={d.id} className="tg-menu-item">
                          <img src={img.src} alt={img.alt} className="tg-menu-thumb" loading="lazy" />
                          <div className="tg-menu-info">
                            <div className="tg-menu-title-row">
                              <strong>
                                {d.name}
                                {isVariant && (
                                  <span className="tg-variant-tag">
                                    Option {variantNum} · {d.id}
                                  </span>
                                )}
                              </strong>
                              <span className="tg-menu-price">₹{d.price_inr}</span>
                            </div>
                            <div className="tg-menu-meta">
                              <span className={`tg-veg-dot ${d.veg_type}`} />
                              <span>{d.veg_type.toUpperCase()}</span>
                              {d.jain_friendly && <span className="tg-pill tg-pill-green">Jain</span>}
                              <span>
                                <Clock size={11} /> {d.prep_minutes}m
                              </span>
                              <span>
                                <Star size={11} fill="currentColor" /> {d.rating.toFixed(1)}
                              </span>
                              {d.spice_level >= 3 && (
                                <span className="tg-spice">
                                  <Flame size={11} /> {d.spice_level}/5
                                </span>
                              )}
                            </div>
                            {d.allergens.length > 0 && (
                              <div className="tg-menu-alg has-alg">
                                Contains: {d.allergens.map((a) => a.replace('_', ' ')).join(', ')}
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            className="tg-btn tg-btn-primary tg-btn-sm"
                            disabled={addingDishId === d.id}
                            onClick={() => void addToCart(d)}
                          >
                            <Plus size={14} /> {addingDishId === d.id ? 'Adding…' : 'Add'}
                          </button>
                        </div>
                      );
                    });
                  })()
                )}
              </div>
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
