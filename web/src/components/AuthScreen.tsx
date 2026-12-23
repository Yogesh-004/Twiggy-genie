import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowLeft, ShieldCheck, Utensils, Lock, ArrowRight } from 'lucide-react';
import { apiFetch, type DietType, type UserProfile } from '../api';
import { BrandLogo } from './BrandLogo';
import { HERO_VISUAL } from '../utils/foodImages';

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const ALLERGEN_OPTIONS = [
  { key: 'peanut', label: 'Peanut' },
  { key: 'tree_nut', label: 'Tree nut' },
  { key: 'dairy', label: 'Dairy' },
  { key: 'gluten', label: 'Gluten' },
  { key: 'soy', label: 'Soy' },
  { key: 'egg', label: 'Egg' },
  { key: 'shellfish', label: 'Shellfish' }
] as const;

type SignupDietChoice = 'all' | 'veg' | 'vegan' | 'egg' | 'nonveg' | 'jain';

const DIET_CHOICES: Array<{ value: SignupDietChoice; apiDiet: DietType; label: string; desc: string }> = [
  { value: 'all', apiDiet: 'nonveg', label: 'All cuisines', desc: 'No dietary restriction — allergies still blocked' },
  { value: 'veg', apiDiet: 'veg', label: 'Vegetarian', desc: 'No meat, fish, or eggs' },
  { value: 'vegan', apiDiet: 'vegan', label: 'Vegan', desc: 'Plant-based — no meat, fish, eggs, or dairy' },
  { value: 'egg', apiDiet: 'egg', label: 'Eggetarian', desc: 'Veg plus egg dishes' },
  { value: 'nonveg', apiDiet: 'nonveg', label: 'Non-vegetarian', desc: 'Includes meat, fish, and eggs' },
  { value: 'jain', apiDiet: 'jain', label: 'Jain', desc: 'Pure veg, Jain-friendly only' }
];

export function AuthScreen({
  initialMode = 'login',
  onSuccess,
  onBack
}: {
  initialMode?: 'login' | 'signup';
  onSuccess: (user: UserProfile, csrf: string) => Promise<void>;
  onBack?: () => void;
}) {
  const [mode, setMode] = useState<'login' | 'signup'>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [dietChoice, setDietChoice] = useState<SignupDietChoice>('all');
  const [allergens, setAllergens] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedDietObj = DIET_CHOICES.find((d) => d.value === dietChoice) ?? DIET_CHOICES[0];

  const selectNoAllergies = () => {
    setAllergens([]);
  };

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
          : { email, password, name, city, diet: selectedDietObj.apiDiet, allergens };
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
    <div className="tg-auth-shell">
      <div className="tg-auth-visual">
        <div className="tg-auth-top">
          <BrandLogo inverted onClick={onBack} />
          {onBack && (
            <button type="button" className="tg-btn tg-btn-ghost-light tg-btn-sm" onClick={onBack}>
              <ArrowLeft size={14} /> Back to home
            </button>
          )}
        </div>

        <div className="tg-auth-photo-card">
          <img src={HERO_VISUAL.src} alt={HERO_VISUAL.alt} />
        </div>

        <div className="tg-auth-copy">
          <h1>Food ordering that never gambles with your diet or allergies.</h1>
          <div className="tg-auth-points">
            <span><Utensils size={14} /> 120 restaurants · 3,000 dishes</span>
            <span><ShieldCheck size={14} /> Fail-closed allergen protection</span>
            <span><Lock size={14} /> Human approval above ₹2,000 (2×)</span>
          </div>
        </div>
      </div>

      <div className="tg-auth-form-side">
        <motion.div
          className="tg-auth-card"
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
        >
          {onBack && (
            <button
              type="button"
              className="tg-btn tg-btn-ghost tg-btn-sm tg-mobile-back"
              onClick={onBack}
            >
              <ArrowLeft size={14} /> Back
            </button>
          )}
          <h2 className="tg-auth-title">
            {mode === 'login' ? 'Welcome back' : 'Create your account'}
          </h2>
          <p className="tg-auth-subtitle">
            {mode === 'login'
              ? 'Sign in to continue to Genie Chat, your cart, and MCP tokens.'
              : 'Set your dietary rules once — enforced across every order.'}
          </p>

          <div className="tg-seg-switch" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              className={`tg-seg-btn ${mode === 'login' ? 'active' : ''}`}
              onClick={() => {
                setMode('login');
                setError(null);
              }}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'signup'}
              className={`tg-seg-btn ${mode === 'signup' ? 'active' : ''}`}
              onClick={() => {
                setMode('signup');
                setError(null);
              }}
            >
              Create account
            </button>
          </div>

          <AnimatePresence>
            {error && (
              <motion.div
                className="tg-alert tg-alert-error"
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
              >
                {error}
              </motion.div>
            )}
          </AnimatePresence>

          <form onSubmit={(e) => void submit(e)}>
            {mode === 'signup' && (
              <div className="tg-field">
                <label htmlFor="auth-name">Full Name</label>
                <input
                  id="auth-name"
                  className="tg-input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  placeholder="Aarav Sharma"
                />
              </div>
            )}
            <div className="tg-field">
              <label htmlFor="auth-email">Email</label>
              <input
                id="auth-email"
                className="tg-input"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                placeholder="you@example.com"
              />
            </div>
            <div className="tg-field">
              <label htmlFor="auth-password">Password</label>
              <input
                id="auth-password"
                className="tg-input"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={8}
                placeholder="At least 8 characters"
              />
            </div>

            {mode === 'signup' && (
              <>
                <div className="tg-form-row">
                  <div className="tg-field">
                    <label htmlFor="auth-city">City</label>
                    <select
                      id="auth-city"
                      className="tg-select"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>
                  <div className="tg-field">
                    <label htmlFor="auth-diet">Dietary Preference</label>
                    <select
                      id="auth-diet"
                      className="tg-select"
                      value={dietChoice}
                      onChange={(e) => setDietChoice(e.target.value as SignupDietChoice)}
                    >
                      {DIET_CHOICES.map((d) => (
                        <option key={d.value} value={d.value}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <p className="tg-field-hint">
                  {selectedDietObj.desc}
                  {dietChoice === 'vegan'
                    ? ' Dairy and egg are blocked automatically even when Allergens is None.'
                    : ''}
                </p>
                <div className="tg-field">
                  <label>Allergies &amp; exclusions</label>
                  <div className="tg-chip-grid" role="group" aria-label="Allergens to block">
                    <button
                      type="button"
                      className={`tg-toggle-chip ${allergens.length === 0 ? 'selected-none' : ''}`}
                      aria-pressed={allergens.length === 0}
                      onClick={selectNoAllergies}
                    >
                      None
                    </button>
                    {ALLERGEN_OPTIONS.map((a) => (
                      <button
                        type="button"
                        key={a.key}
                        className={`tg-toggle-chip ${allergens.includes(a.key) ? 'selected' : ''}`}
                        aria-pressed={allergens.includes(a.key)}
                        onClick={() => toggleAllergen(a.key)}
                      >
                        {a.label}
                      </button>
                    ))}
                  </div>
                  <p className="tg-field-hint">
                    {allergens.length === 0
                      ? 'No known allergies selected. Selecting any allergen clears None.'
                      : `Blocking: ${allergens.map((a) => a.replace('_', ' ')).join(', ')}. Always enforced independently of your diet.`}
                  </p>
                </div>
              </>
            )}

            <button className="tg-btn tg-btn-primary tg-btn-full tg-btn-lg" type="submit" disabled={busy}>
              {busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
              {!busy && <ArrowRight size={16} />}
            </button>
          </form>
        </motion.div>
      </div>
    </div>
  );
}
