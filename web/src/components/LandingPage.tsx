import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  ShieldCheck,
  Sparkles,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Lock,
  Utensils,
  ChefHat,
  Cpu,
  MessageSquare,
  MapPin
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { HERO_VISUAL, SHOWCASE_CATEGORIES, SHOWCASE_DISHES } from '../utils/foodImages';
import { getIstMealPeriod, getMsUntilNextMealBoundary } from '../../../src/clock';

interface LandingPageProps {
  onStartOrdering: (prefillPrompt?: string) => void;
  onExploreRestaurants: () => void;
  onSignIn: () => void;
  onOpenApp?: () => void;
  isAuthenticated?: boolean;
}

const EASE = [0.22, 1, 0.36, 1] as const;

export function LandingPage({
  onStartOrdering,
  onExploreRestaurants,
  onSignIn,
  onOpenApp,
  isAuthenticated = false
}: LandingPageProps) {
  const [mealPeriod, setMealPeriod] = useState(() => getIstMealPeriod(new Date()));

  useEffect(() => {
    let timeoutId: number | undefined;

    const scheduleNext = () => {
      const now = new Date();
      setMealPeriod(getIstMealPeriod(now));
      // Add a small 100ms buffer so the callback executes cleanly inside the new boundary minute.
      const delayMs = getMsUntilNextMealBoundary(now) + 100;
      timeoutId = window.setTimeout(scheduleNext, delayMs);
    };

    const refreshNow = () => {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      scheduleNext();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') refreshNow();
    };

    timeoutId = window.setTimeout(scheduleNext, getMsUntilNextMealBoundary(new Date()) + 100);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', refreshNow);

    return () => {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', refreshNow);
    };
  }, []);

  return (
    <div className="tg-landing">
      {/* Navigation */}
      <header className="tg-land-nav">
        <div className="tg-wrap tg-land-nav-inner">
          <BrandLogo />
          <nav className="tg-land-links" aria-label="Primary">
            <a href="#categories">Cuisines</a>
            <a href="#dishes">Dishes</a>
            <a href="#how-it-works">How It Works</a>
            <a href="#safety">Safety</a>
          </nav>
          <div className="tg-land-actions">
            {isAuthenticated && onOpenApp ? (
              <button type="button" className="tg-btn tg-btn-primary" onClick={onOpenApp}>
                Open Genie <ArrowRight size={15} />
              </button>
            ) : (
              <>
                <button type="button" className="tg-btn tg-btn-ghost" onClick={onSignIn}>
                  Sign in
                </button>
                <button type="button" className="tg-btn tg-btn-primary" onClick={() => onStartOrdering()}>
                  Start Ordering <ArrowRight size={15} />
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      <main>
        {/* HERO */}
        <section className="tg-hero">
          <div className="tg-wrap tg-hero-grid">
            <motion.div
              className="tg-hero-copy"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, ease: EASE }}
            >
              <div className="tg-eyebrow">
                <Sparkles size={14} /> AI Food Concierge · Built on MCP v2
              </div>
              <h1 className="tg-hero-title">
                Order {mealPeriod.mealPhrase} by <em>conversation.</em> Safely.
              </h1>
              <p className="tg-hero-sub">
                Tell Twiggy Genie what you crave, your budget, and how fast you want it. Every dish is checked server-side against your diet and allergies — and nothing is ever placed without your explicit confirmation.
              </p>

              <div className="tg-hero-ctas">
                <button type="button" className="tg-btn tg-btn-primary tg-btn-lg" onClick={() => onStartOrdering()}>
                  Start Ordering <ArrowRight size={17} />
                </button>
                <button type="button" className="tg-btn tg-btn-secondary tg-btn-lg" onClick={onExploreRestaurants}>
                  Explore Restaurants
                </button>
              </div>

              <div className="tg-hero-facts">
                <span><strong>120</strong> Restaurants</span>
                <span className="tg-dot-sep" />
                <span><strong>3,000</strong> Real Dishes</span>
                <span className="tg-dot-sep" />
                <span><strong>6</strong> Indian Cities</span>
              </div>
            </motion.div>

            <motion.div
              className="tg-hero-stage"
              initial={{ opacity: 0, scale: 0.96, y: 16 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={{ duration: 0.65, delay: 0.08, ease: EASE }}
            >
              <div className="tg-hero-glow" aria-hidden="true" />
              <div className="tg-hero-photo-frame tg-float-slow">
                <img src={HERO_VISUAL.src} alt={HERO_VISUAL.alt} className="tg-hero-photo" />
              </div>

              <motion.div
                className="tg-float-card tg-fc-top"
                animate={{ y: [0, -7, 0] }}
                transition={{ duration: 4.6, repeat: Infinity, ease: 'easeInOut' }}
              >
                <span className="tg-fc-icon green"><ShieldCheck size={16} /></span>
                <div>
                  <strong>VEG · No Peanuts</strong>
                  <span>Checked server-side</span>
                </div>
              </motion.div>

              <motion.div
                className="tg-float-card tg-fc-bottom"
                animate={{ y: [0, 6, 0] }}
                transition={{ duration: 5.2, repeat: Infinity, ease: 'easeInOut', delay: 0.6 }}
              >
                <span className="tg-fc-icon orange"><Clock size={16} /></span>
                <div>
                  <strong>Preview First</strong>
                  <span>Explicit 1× / 2× approval</span>
                </div>
              </motion.div>
            </motion.div>
          </div>
        </section>

        {/* CATEGORIES */}
        <section id="categories" className="tg-section tg-section-white">
          <div className="tg-wrap">
            <div className="tg-section-head">
              <div>
                <span className="tg-kicker">Explore Cuisines</span>
                <h2 className="tg-section-title">What are you in the mood for?</h2>
              </div>
              <button type="button" className="tg-btn tg-btn-secondary" onClick={onExploreRestaurants}>
                Browse all restaurants <ArrowRight size={15} />
              </button>
            </div>

            <div className="tg-cat-grid">
              {SHOWCASE_CATEGORIES.map((cat) => (
                <motion.button
                  key={cat.key}
                  type="button"
                  className="tg-cat-card"
                  onClick={() => onStartOrdering(`Show me ${cat.label} dishes`)}
                  initial={{ opacity: 1, y: 0 }}
                  whileHover={{ y: -4 }}
                  transition={{ duration: 0.2, ease: EASE }}
                >
                  <div className="tg-cat-img-wrap">
                    <img src={cat.image.src} alt={cat.image.alt} loading="lazy" />
                  </div>
                  <div className="tg-cat-meta">
                    <strong>{cat.label}</strong>
                    <span>{cat.subtitle}</span>
                  </div>
                </motion.button>
              ))}
            </div>
          </div>
        </section>

        {/* SIGNATURE DISHES */}
        <section id="dishes" className="tg-section tg-section-cream">
          <div className="tg-wrap">
            <div className="tg-section-head">
              <div>
                <span className="tg-kicker">Popular Across Our Catalog</span>
                <h2 className="tg-section-title">Dishes people ask Genie for first.</h2>
              </div>
              <p className="tg-section-note">
                Representative photography of real Indian menu items. Live availability, prices, and allergens come directly from your city&apos;s restaurants.
              </p>
            </div>

            <div className="tg-dish-grid">
              {SHOWCASE_DISHES.map((dish) => (
                <motion.article
                  key={dish.name}
                  className="tg-dish-card"
                  initial={{ opacity: 1, y: 0 }}
                  whileHover={{ y: -4 }}
                  transition={{ duration: 0.2, ease: EASE }}
                >
                  <div className="tg-dish-media">
                    <img src={dish.image.src} alt={dish.image.alt} loading="lazy" />
                    <span className="tg-dish-tag">{dish.tag}</span>
                  </div>
                  <div className="tg-dish-body">
                    <div className="tg-dish-cuisine">{dish.cuisine}</div>
                    <h3>{dish.name}</h3>
                    <button
                      type="button"
                      className="tg-dish-cta"
                      onClick={() => onStartOrdering(dish.prompt)}
                    >
                      Ask Genie for this <ArrowRight size={14} />
                    </button>
                  </div>
                </motion.article>
              ))}
            </div>
          </div>
        </section>

        {/* HOW IT WORKS */}
        <section id="how-it-works" className="tg-section tg-section-white">
          <div className="tg-wrap tg-how-grid">
            <div>
              <span className="tg-kicker">How Twiggy Genie Works</span>
              <h2 className="tg-section-title">An AI concierge that thinks before it touches your cart.</h2>
              <p className="tg-body-lead">
                Unlike an ordinary restaurant list, Genie understands cravings, spice levels, budgets, and delivery windows — while delegating every safety and money decision to deterministic PostgreSQL services.
              </p>

              <div className="tg-steps">
                <div className="tg-step-row">
                  <div className="tg-step-num">01</div>
                  <div>
                    <h3>Describe dinner naturally</h3>
                    <p>&ldquo;Something spicy under ₹300, no peanuts, arrives in 30 minutes&rdquo; — type it or speak it.</p>
                  </div>
                </div>
                <div className="tg-step-row">
                  <div className="tg-step-num">02</div>
                  <div>
                    <h3>Safety runs server-side</h3>
                    <p>Every dish is checked against your diet, allergen synonyms, restaurant hours, and cart total in integer paise.</p>
                  </div>
                </div>
                <div className="tg-step-row">
                  <div className="tg-step-num">03</div>
                  <div>
                    <h3>Preview, approve, track live</h3>
                    <p>The model has no direct <code>place_order</code> tool. You confirm the exact preview — twice if over ₹2,000.</p>
                  </div>
                </div>
              </div>
            </div>

            <div className="tg-mock-window" aria-label="Example conversation preview">
              <div className="tg-mock-bar">
                <span className="tg-mock-dot" />
                <span className="tg-mock-dot" />
                <span className="tg-mock-dot" />
                <span className="tg-mock-label">Twiggy Genie · Concierge Preview</span>
              </div>
              <div className="tg-mock-chat">
                <div className="tg-mock-user">Spicy veg lunch under ₹350, no peanuts</div>
                <div className="tg-mock-trace">
                  <span>search_restaurants</span>
                  <span>add_to_cart</span>
                  <span>preview_order</span>
                </div>
                <div className="tg-mock-bot">
                  Found a safe match matching <strong>VEG · No Peanut</strong> with estimated delivery right on time. Review your preview before placing:
                  <div className="tg-mock-preview">
                    <div>
                      <strong>Order Preview Ready</strong>
                      <span>Expires in 5 min · Hash-bound</span>
                    </div>
                    <span className="tg-pill tg-pill-green"><CheckCircle2 size={12} /> Safe</span>
                  </div>
                </div>
                <div className="tg-mock-user">Yes, but make it two</div>
                <div className="tg-mock-bot subtle">
                  <AlertTriangle size={13} /> Cart edited — no order placed. Generated a fresh preview for explicit confirmation.
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* TRUST & SAFETY */}
        <section id="safety" className="tg-section tg-section-dark">
          <div className="tg-wrap">
            <div className="tg-section-head">
              <div>
                <span className="tg-kicker light">Built for Trust</span>
                <h2 className="tg-section-title light">Safety never relies on a prompt alone.</h2>
              </div>
              <p className="tg-section-note light">
                Every rule executes deterministically in the shared commerce domain layer used by REST, MCP v2, and Genie Chat.
              </p>
            </div>

            <div className="tg-trust-grid-4">
              <div className="tg-trust-tile">
                <ShieldCheck size={22} />
                <h3>Fail-Closed Allergens</h3>
                <p>Generic &ldquo;nut&rdquo; expands to peanuts and tree nuts. Unknown or missing allergen data is never treated as safe.</p>
              </div>
              <div className="tg-trust-tile">
                <ChefHat size={22} />
                <h3>Strict Diet Policies</h3>
                <p>All cuisines, Vegetarian, Vegan, Eggetarian, and Jain rules enforced on every search, menu fetch, and cart mutation.</p>
              </div>
              <div className="tg-trust-tile">
                <Lock size={22} />
                <h3>Human Approval Gate</h3>
                <p>Single-use, expiring, hash-bound previews. Orders strictly above ₹2,000 require a second explicit confirmation.</p>
              </div>
              <div className="tg-trust-tile">
                <Cpu size={22} />
                <h3>MCP v2 Ready</h3>
                <p>Connect external AI clients to all 8 tools at <code>/mcp</code> using revocable SHA-256 hashed Bearer tokens.</p>
              </div>
            </div>

            <div className="tg-cta-band">
              <div>
                <h3>Ready for a safer way to order?</h3>
                <p>Create your dietary profile once and let Twiggy Genie handle the rest across 6 Indian cities.</p>
              </div>
              <button type="button" className="tg-btn tg-btn-primary tg-btn-lg" onClick={() => onStartOrdering()}>
                Start Ordering <ArrowRight size={17} />
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* FOOTER */}
      <footer className="tg-footer">
        <div className="tg-wrap tg-footer-grid">
          <div>
            <BrandLogo inverted />
            <p className="tg-footer-desc">
              A safety-first AI food concierge powered by Gemini, deterministic PostgreSQL policies, and MCP TypeScript SDK v2.
            </p>
          </div>
          <div>
            <h4>Product</h4>
            <a href="#categories">Cuisines</a>
            <a href="#dishes">Popular Dishes</a>
            <a href="#how-it-works">How It Works</a>
            <a href="#safety">Safety Architecture</a>
          </div>
          <div>
            <h4>Cities Served</h4>
            <div className="tg-city-list">
              <span><MapPin size={12} /> Bengaluru</span>
              <span><MapPin size={12} /> Mumbai</span>
              <span><MapPin size={12} /> Delhi</span>
              <span><MapPin size={12} /> Hyderabad</span>
              <span><MapPin size={12} /> Chennai</span>
              <span><MapPin size={12} /> Pune</span>
            </div>
          </div>
          <div>
            <h4>Built With</h4>
            <span><MessageSquare size={12} /> Gemini AI Concierge</span>
            <span><Utensils size={12} /> 120 Restaurants · 3,000 Dishes</span>
            <span><ShieldCheck size={12} /> 8 Authenticated MCP Tools</span>
          </div>
        </div>
        <div className="tg-wrap tg-footer-bottom">
          <span>Twiggy Genie · India AI Open Round 2</span>
          <span>Original studio-generated representative food photography. Live menus &amp; pricing come directly from the database.</span>
        </div>
      </footer>
    </div>
  );
}
